begin;

alter table public.messages
  add column if not exists delivered_at timestamptz,
  add column if not exists reply_to_message_id uuid references public.messages(id) on delete set null,
  add column if not exists reply_excerpt text;

alter table public.chat_group_messages
  add column if not exists reply_to_message_id uuid references public.chat_group_messages(id) on delete set null,
  add column if not exists reply_excerpt text;

alter table public.chat_groups
  add column if not exists avatar_path text;

create table if not exists public.chat_message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '😂', '👍', '😮', '😢', '🔥')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.chat_group_message_reactions (
  message_id uuid not null references public.chat_group_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '😂', '👍', '😮', '😢', '🔥')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.chat_group_message_receipts (
  message_id uuid not null references public.chat_group_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  delivered_at timestamptz,
  seen_at timestamptz,
  primary key (message_id, user_id)
);

create table if not exists public.chat_pins (
  user_id uuid not null references public.profiles(id) on delete cascade,
  conversation_type text not null check (conversation_type in ('direct', 'group')),
  conversation_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, conversation_type, conversation_id)
);

create index if not exists messages_pair_created_idx
  on public.messages (sender_id, receiver_id, created_at desc, id desc);
create index if not exists chat_group_messages_latest_idx
  on public.chat_group_messages (group_id, created_at desc, id desc);
create index if not exists chat_group_receipts_user_seen_idx
  on public.chat_group_message_receipts (user_id, seen_at, message_id);
create index if not exists chat_message_reactions_message_idx
  on public.chat_message_reactions (message_id);
create index if not exists chat_group_message_reactions_message_idx
  on public.chat_group_message_reactions (message_id);

alter table public.chat_message_reactions enable row level security;
alter table public.chat_group_message_reactions enable row level security;
alter table public.chat_group_message_receipts enable row level security;
alter table public.chat_pins enable row level security;

grant select, insert, update, delete on public.chat_message_reactions,
  public.chat_group_message_reactions, public.chat_pins to authenticated;
grant select, update (delivered_at, seen_at) on public.chat_group_message_receipts to authenticated;
revoke insert, delete on public.chat_group_message_receipts from public, anon, authenticated;

drop policy if exists "Conversation members can read direct reactions" on public.chat_message_reactions;
create policy "Conversation members can read direct reactions"
on public.chat_message_reactions for select to authenticated
using (exists (select 1 from public.messages m where m.id = message_id));

drop policy if exists "Members can manage their direct reactions" on public.chat_message_reactions;
create policy "Members can manage their direct reactions"
on public.chat_message_reactions for all to authenticated
using (user_id = (select auth.uid()) and exists (select 1 from public.messages m where m.id = message_id))
with check (user_id = (select auth.uid()) and exists (select 1 from public.messages m where m.id = message_id));

drop policy if exists "Group members can read reactions" on public.chat_group_message_reactions;
create policy "Group members can read reactions"
on public.chat_group_message_reactions for select to authenticated
using (exists (
  select 1 from public.chat_group_messages m
  where m.id = message_id
    and public.is_chat_group_member(m.group_id)
));

drop policy if exists "Members can manage their group reactions" on public.chat_group_message_reactions;
create policy "Members can manage their group reactions"
on public.chat_group_message_reactions for all to authenticated
using (user_id = (select auth.uid()) and exists (
  select 1 from public.chat_group_messages m
  where m.id = message_id and public.is_chat_group_member(m.group_id)
))
with check (user_id = (select auth.uid()) and exists (
  select 1 from public.chat_group_messages m
  where m.id = message_id and public.is_chat_group_member(m.group_id)
));

drop policy if exists "Group members can read message receipts" on public.chat_group_message_receipts;
create policy "Group members can read message receipts"
on public.chat_group_message_receipts for select to authenticated
using (exists (
  select 1 from public.chat_group_messages m
  where m.id = message_id and public.is_chat_group_member(m.group_id)
));

drop policy if exists "Recipients can update their message receipts" on public.chat_group_message_receipts;
create policy "Recipients can update their message receipts"
on public.chat_group_message_receipts for update to authenticated
using (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.chat_group_messages message
    where message.id = message_id and public.is_chat_group_member(message.group_id)
  )
)
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.chat_group_messages message
    where message.id = message_id and public.is_chat_group_member(message.group_id)
  )
);

drop policy if exists "Members can manage their conversation pins" on public.chat_pins;
create policy "Members can manage their conversation pins"
on public.chat_pins for all to authenticated
using (user_id = (select auth.uid()))
with check (
  user_id = (select auth.uid())
  and (
    (conversation_type = 'direct' and public.is_friend(conversation_id))
    or (conversation_type = 'group' and public.is_chat_group_member(conversation_id))
  )
);

create or replace function public.set_chat_reply_excerpt()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  original_body text;
  original_media text;
begin
  if new.reply_to_message_id is null then
    new.reply_excerpt := null;
    return new;
  end if;

  if tg_table_name = 'messages' then
    select m.body, m.media_path into original_body, original_media
    from public.messages m
    where m.id = new.reply_to_message_id
      and ((m.sender_id = new.sender_id and m.receiver_id = new.receiver_id)
        or (m.sender_id = new.receiver_id and m.receiver_id = new.sender_id));
  else
    select m.body, m.media_path into original_body, original_media
    from public.chat_group_messages m
    where m.id = new.reply_to_message_id and m.group_id = new.group_id;
  end if;

  if not found then
    raise exception 'Choose a message from this conversation to reply to.';
  end if;
  new.reply_excerpt := left(
    case when btrim(coalesce(original_body, '')) <> '' then original_body else 'Attachment' end,
    180
  );
  return new;
end;
$$;

drop trigger if exists messages_reply_excerpt on public.messages;
create trigger messages_reply_excerpt
before insert or update of reply_to_message_id on public.messages
for each row execute function public.set_chat_reply_excerpt();

drop trigger if exists group_messages_reply_excerpt on public.chat_group_messages;
create trigger group_messages_reply_excerpt
before insert or update of reply_to_message_id on public.chat_group_messages
for each row execute function public.set_chat_reply_excerpt();
revoke all on function public.set_chat_reply_excerpt() from public, anon, authenticated;

create or replace function public.protect_message_content()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.sender_id is distinct from old.sender_id
     or new.receiver_id is distinct from old.receiver_id
     or new.media_path is distinct from old.media_path
     or new.created_at is distinct from old.created_at
     or new.updated_at is distinct from old.updated_at then
    raise exception 'Message details cannot be changed.';
  end if;
  if new.body is distinct from old.body and old.sender_id is distinct from (select auth.uid()) then
    raise exception 'Only the sender can edit a message.';
  end if;
  if new.read_at is distinct from old.read_at and old.receiver_id is distinct from (select auth.uid()) then
    raise exception 'Only the recipient can mark a message as read.';
  end if;
  if new.delivered_at is distinct from old.delivered_at and old.receiver_id is distinct from (select auth.uid()) then
    raise exception 'Only the recipient can mark a message as delivered.';
  end if;
  if new.reply_to_message_id is distinct from old.reply_to_message_id
     and old.sender_id is distinct from (select auth.uid()) then
    raise exception 'Only the sender can change a reply.';
  end if;
  if new.body is distinct from old.body then new.updated_at := now(); end if;
  return new;
end;
$$;

grant update (body, read_at, delivered_at, reply_to_message_id) on public.messages to authenticated;

create or replace function public.protect_chat_group_message()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.group_id is distinct from old.group_id
     or new.sender_id is distinct from old.sender_id
     or new.media_path is distinct from old.media_path
     or new.created_at is distinct from old.created_at
     or new.updated_at is distinct from old.updated_at then
    raise exception 'Message details cannot be changed.';
  end if;
  if new.body is distinct from old.body and old.sender_id is distinct from (select auth.uid()) then
    raise exception 'Only the sender can edit this message.';
  end if;
  if new.reply_to_message_id is distinct from old.reply_to_message_id
     and old.sender_id is distinct from (select auth.uid()) then
    raise exception 'Only the sender can change a reply.';
  end if;
  if new.body is distinct from old.body then new.updated_at := now(); end if;
  return new;
end;
$$;

grant update (body, reply_to_message_id) on public.chat_group_messages to authenticated;

create or replace function public.protect_group_message_receipt()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.message_id is distinct from old.message_id
     or new.user_id is distinct from old.user_id
     or (new.delivered_at is distinct from old.delivered_at and new.delivered_at is not null and new.delivered_at > now())
     or (new.seen_at is distinct from old.seen_at and new.seen_at is not null and new.seen_at > now()) then
    raise exception 'Message receipt details cannot be changed.';
  end if;
  if old.user_id is distinct from (select auth.uid()) then
    raise exception 'Only the recipient can update their message receipt.';
  end if;
  return new;
end;
$$;
drop trigger if exists group_message_receipt_guard on public.chat_group_message_receipts;
create trigger group_message_receipt_guard
before update on public.chat_group_message_receipts
for each row execute function public.protect_group_message_receipt();
revoke all on function public.protect_group_message_receipt() from public, anon, authenticated;

create or replace function public.add_group_message_receipts()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.chat_group_message_receipts (message_id, user_id)
  select new.id, member.user_id
  from public.chat_group_members member
  where member.group_id = new.group_id and member.user_id <> new.sender_id
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists group_message_receipts_after_insert on public.chat_group_messages;
create trigger group_message_receipts_after_insert
after insert on public.chat_group_messages
for each row execute function public.add_group_message_receipts();
revoke all on function public.add_group_message_receipts() from public, anon, authenticated;

create or replace function public.mark_group_messages_seen(target_group uuid, message_ids uuid[])
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  update public.chat_group_message_receipts receipt
  set delivered_at = coalesce(receipt.delivered_at, now()), seen_at = coalesce(receipt.seen_at, now())
  from public.chat_group_messages message
  where receipt.message_id = message.id
    and message.group_id = target_group
    and message.id = any(message_ids)
    and message.sender_id <> (select auth.uid())
    and receipt.user_id = (select auth.uid());
end;
$$;
revoke all on function public.mark_group_messages_seen(uuid, uuid[]) from public, anon;
grant execute on function public.mark_group_messages_seen(uuid, uuid[]) to authenticated;

create or replace function public.read_conversation_page(
  other_user uuid,
  before_created_at timestamptz default null,
  before_message_id uuid default null,
  page_size integer default 50
)
returns setof public.messages language sql stable security invoker set search_path = ''
as $$
  select message.*
  from public.messages message
  where (
    (message.sender_id = (select auth.uid()) and message.receiver_id = other_user)
    or (message.sender_id = other_user and message.receiver_id = (select auth.uid()))
  )
    and (
      before_created_at is null
      or (message.created_at, message.id) < (before_created_at, before_message_id)
    )
  order by message.created_at desc, message.id desc
  limit greatest(1, least(page_size, 100));
$$;
revoke all on function public.read_conversation_page(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.read_conversation_page(uuid, timestamptz, uuid, integer) to authenticated;

create or replace function public.read_group_conversation_page(
  target_group uuid,
  before_created_at timestamptz default null,
  before_message_id uuid default null,
  page_size integer default 50
)
returns setof public.chat_group_messages language sql stable security invoker set search_path = ''
as $$
  select message.*
  from public.chat_group_messages message
  where message.group_id = target_group
    and (
      before_created_at is null
      or (message.created_at, message.id) < (before_created_at, before_message_id)
    )
  order by message.created_at desc, message.id desc
  limit greatest(1, least(page_size, 100));
$$;
revoke all on function public.read_group_conversation_page(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.read_group_conversation_page(uuid, timestamptz, uuid, integer) to authenticated;

create or replace function public.read_direct_message_context(other_user uuid, target_message uuid, page_size integer default 50)
returns setof public.messages language sql stable security invoker set search_path = ''
as $$
  with target as (
    select message.created_at, message.id
    from public.messages message
    where message.id = target_message and (
      (message.sender_id = (select auth.uid()) and message.receiver_id = other_user)
      or (message.sender_id = other_user and message.receiver_id = (select auth.uid()))
    )
  ),
  before_target as (
    select message.*
    from public.messages message, target
    where (
      (message.sender_id = (select auth.uid()) and message.receiver_id = other_user)
      or (message.sender_id = other_user and message.receiver_id = (select auth.uid()))
    )
      and (message.created_at, message.id) <= (target.created_at, target.id)
    order by message.created_at desc, message.id desc
    limit greatest(1, least(page_size, 100)) / 2
  ),
  after_target as (
    select message.*
    from public.messages message, target
    where (
      (message.sender_id = (select auth.uid()) and message.receiver_id = other_user)
      or (message.sender_id = other_user and message.receiver_id = (select auth.uid()))
    )
      and (message.created_at, message.id) > (target.created_at, target.id)
    order by message.created_at, message.id
    limit greatest(1, least(page_size, 100)) / 2
  )
  select * from before_target
  union all
  select * from after_target
  order by created_at, id;
$$;
revoke all on function public.read_direct_message_context(uuid, uuid, integer) from public, anon;
grant execute on function public.read_direct_message_context(uuid, uuid, integer) to authenticated;

create or replace function public.read_group_message_context(target_group uuid, target_message uuid, page_size integer default 50)
returns setof public.chat_group_messages language sql stable security invoker set search_path = ''
as $$
  with target as (
    select message.created_at, message.id
    from public.chat_group_messages message
    where message.id = target_message and message.group_id = target_group
  ),
  before_target as (
    select message.*
    from public.chat_group_messages message, target
    where message.group_id = target_group
      and (message.created_at, message.id) <= (target.created_at, target.id)
    order by message.created_at desc, message.id desc
    limit greatest(1, least(page_size, 100)) / 2
  ),
  after_target as (
    select message.*
    from public.chat_group_messages message, target
    where message.group_id = target_group
      and (message.created_at, message.id) > (target.created_at, target.id)
    order by message.created_at, message.id
    limit greatest(1, least(page_size, 100)) / 2
  )
  select * from before_target
  union all
  select * from after_target
  order by created_at, id;
$$;
revoke all on function public.read_group_message_context(uuid, uuid, integer) from public, anon;
grant execute on function public.read_group_message_context(uuid, uuid, integer) to authenticated;

create or replace function public.search_direct_messages(other_user uuid, query_text text, result_limit integer default 50)
returns setof public.messages language sql stable security invoker set search_path = ''
as $$
  select message.*
  from public.messages message
  where (
    (message.sender_id = (select auth.uid()) and message.receiver_id = other_user)
    or (message.sender_id = other_user and message.receiver_id = (select auth.uid()))
  )
    and length(btrim(coalesce(query_text, ''))) > 0
    and message.body ilike '%' || btrim(query_text) || '%'
  order by message.created_at desc, message.id desc
  limit greatest(1, least(result_limit, 100));
$$;
revoke all on function public.search_direct_messages(uuid, text, integer) from public, anon;
grant execute on function public.search_direct_messages(uuid, text, integer) to authenticated;

create or replace function public.search_group_messages(target_group uuid, query_text text, result_limit integer default 50)
returns setof public.chat_group_messages language sql stable security invoker set search_path = ''
as $$
  select message.*
  from public.chat_group_messages message
  where message.group_id = target_group
    and length(btrim(coalesce(query_text, ''))) > 0
    and message.body ilike '%' || btrim(query_text) || '%'
  order by message.created_at desc, message.id desc
  limit greatest(1, least(result_limit, 100));
$$;
revoke all on function public.search_group_messages(uuid, text, integer) from public, anon;
grant execute on function public.search_group_messages(uuid, text, integer) to authenticated;

create or replace function public.update_chat_group(
  target_group uuid,
  group_title text,
  group_avatar_path text
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.chat_groups group_row
    where group_row.id = target_group and group_row.created_by = (select auth.uid())
  ) then
    raise exception 'Only the group creator can update group details.';
  end if;
  if group_title is null or length(btrim(group_title)) not between 1 and 60 then
    raise exception 'Group names must be between 1 and 60 characters.';
  end if;
  if group_avatar_path is not null
     and group_avatar_path !~ ('^group-avatars/' || target_group::text || '/[0-9a-f-]+[.](jpeg|png|webp)$') then
    raise exception 'Choose a supported group photo.';
  end if;
  update public.chat_groups
  set title = btrim(group_title), avatar_path = group_avatar_path
  where id = target_group;
end;
$$;
revoke all on function public.update_chat_group(uuid, text, text) from public, anon;
grant execute on function public.update_chat_group(uuid, text, text) to authenticated;

create or replace function public.remove_chat_group_member(target_group uuid, target_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  group_owner uuid;
begin
  select created_by into group_owner
  from public.chat_groups where id = target_group for update;
  if group_owner is null or actor is null then
    raise exception 'This group is no longer available.';
  end if;
  if target_user = group_owner or (actor <> group_owner and target_user <> actor) then
    raise exception 'Only the group creator can remove other members.';
  end if;
  delete from public.chat_group_members
  where group_id = target_group and user_id = target_user;
  if not found then raise exception 'This member is no longer in the group.'; end if;
end;
$$;
revoke all on function public.remove_chat_group_member(uuid, uuid) from public, anon;
grant execute on function public.remove_chat_group_member(uuid, uuid) to authenticated;

create table if not exists public.chat_calls (
  id uuid primary key default gen_random_uuid(),
  room_name text not null unique default ('om-' || gen_random_uuid()::text),
  initiator_id uuid not null references public.profiles(id) on delete cascade,
  conversation_type text not null check (conversation_type in ('direct', 'group')),
  conversation_id uuid not null,
  media_type text not null check (media_type in ('audio', 'video')),
  status text not null default 'ringing' check (status in ('ringing', 'active', 'ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create table if not exists public.chat_call_participants (
  call_id uuid not null references public.chat_calls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  participant_status text not null check (participant_status in ('ringing', 'accepted', 'declined', 'left')),
  joined_at timestamptz,
  primary key (call_id, user_id)
);

create index if not exists chat_calls_conversation_status_idx
  on public.chat_calls (conversation_type, conversation_id, status, created_at desc);
create index if not exists chat_call_participants_user_status_idx
  on public.chat_call_participants (user_id, participant_status, call_id);

alter table public.chat_calls enable row level security;
alter table public.chat_call_participants enable row level security;
grant select on public.chat_calls, public.chat_call_participants to authenticated;
revoke insert, update, delete on public.chat_calls, public.chat_call_participants from public, anon, authenticated;

create or replace function public.is_chat_call_participant(target_call uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.chat_call_participants participant
    where participant.call_id = target_call and participant.user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_chat_call_participant(uuid) from public, anon;
grant execute on function public.is_chat_call_participant(uuid) to authenticated;

drop policy if exists "Call participants can read call details" on public.chat_calls;
create policy "Call participants can read call details"
on public.chat_calls for select to authenticated
using (public.is_chat_call_participant(id));

drop policy if exists "Call participants can see invited members" on public.chat_call_participants;
create policy "Call participants can see invited members"
on public.chat_call_participants for select to authenticated
using (public.is_chat_call_participant(call_id));

create or replace function public.can_join_chat_call(target_call uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.chat_calls call_row
    join public.chat_call_participants participant on participant.call_id = call_row.id
    where call_row.id = target_call
      and call_row.status in ('ringing', 'active')
      and participant.user_id = (select auth.uid())
      and participant.participant_status = 'accepted'
      and (
        (call_row.conversation_type = 'direct' and public.is_friend(call_row.conversation_id))
        or (call_row.conversation_type = 'group' and public.is_chat_group_member(call_row.conversation_id))
      )
  );
$$;
revoke all on function public.can_join_chat_call(uuid) from public, anon;
grant execute on function public.can_join_chat_call(uuid) to authenticated;

create or replace function public.create_chat_call(target_conversation uuid, requested_media_type text, requested_conversation_type text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  new_call uuid;
begin
  if actor is null then raise exception 'Sign in to start a call.'; end if;
  if requested_media_type not in ('audio', 'video') then raise exception 'Choose audio or video.'; end if;
  if requested_conversation_type not in ('direct', 'group') then raise exception 'This conversation cannot be called.'; end if;

  if exists (
    select 1
    from public.chat_call_participants participant
    join public.chat_calls call_row on call_row.id = participant.call_id
    where participant.user_id = actor and call_row.status in ('ringing', 'active')
  ) then
    raise exception 'End your current call before starting another.';
  end if;

  if requested_conversation_type = 'direct' then
    if target_conversation = actor or not public.is_friend(target_conversation) then
      raise exception 'Calls are available only with accepted friends.';
    end if;
  elsif not public.is_chat_group_member(target_conversation) then
    raise exception 'Only group members can start a group call.';
  end if;

  insert into public.chat_calls (initiator_id, conversation_type, conversation_id, media_type)
  values (actor, requested_conversation_type, target_conversation, requested_media_type)
  returning id into new_call;

  insert into public.chat_call_participants (call_id, user_id, participant_status, joined_at)
  values (new_call, actor, 'accepted', now());

  if requested_conversation_type = 'direct' then
    insert into public.chat_call_participants (call_id, user_id, participant_status)
    values (new_call, target_conversation, 'ringing');
  else
    insert into public.chat_call_participants (call_id, user_id, participant_status)
    select new_call, member.user_id, 'ringing'
    from public.chat_group_members member
    where member.group_id = target_conversation and member.user_id <> actor;
  end if;

  return new_call;
end;
$$;
revoke all on function public.create_chat_call(uuid, text, text) from public, anon;
grant execute on function public.create_chat_call(uuid, text, text) to authenticated;

create or replace function public.respond_to_chat_call(target_call uuid, response text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if response not in ('accepted', 'declined') then raise exception 'Choose accept or decline.'; end if;
  update public.chat_call_participants participant
  set participant_status = response,
      joined_at = case when response = 'accepted' then now() else null end
  from public.chat_calls call_row
  where participant.call_id = target_call
    and participant.user_id = actor
    and participant.participant_status = 'ringing'
    and call_row.id = target_call
    and call_row.status in ('ringing', 'active');
  if not found then raise exception 'This call is no longer ringing.'; end if;
  if response = 'accepted' then
    update public.chat_calls set status = 'active' where id = target_call and status = 'ringing';
  else
    update public.chat_calls call_row
    set status = 'ended', ended_at = now()
    where call_row.id = target_call
      and call_row.status = 'ringing'
      and not exists (
        select 1 from public.chat_call_participants participant
        where participant.call_id = target_call and participant.participant_status = 'ringing'
      );
  end if;
end;
$$;
revoke all on function public.respond_to_chat_call(uuid, text) from public, anon;
grant execute on function public.respond_to_chat_call(uuid, text) to authenticated;

create or replace function public.end_chat_call(target_call uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_chat_call_participant(target_call) then
    raise exception 'Only a call participant can end this call.';
  end if;
  update public.chat_calls
  set status = 'ended', ended_at = now()
  where id = target_call and status <> 'ended';
  update public.chat_call_participants
  set participant_status = 'left'
  where call_id = target_call and participant_status in ('ringing', 'accepted');
end;
$$;
revoke all on function public.end_chat_call(uuid) from public, anon;
grant execute on function public.end_chat_call(uuid) to authenticated;

create or replace function public.read_my_chat_calls()
returns table (
  call_id uuid,
  room_name text,
  initiator_id uuid,
  conversation_type text,
  conversation_id uuid,
  media_type text,
  call_status text,
  participant_status text,
  created_at timestamptz
)
language sql stable security invoker set search_path = ''
as $$
  select call_row.id, call_row.room_name, call_row.initiator_id, call_row.conversation_type,
    call_row.conversation_id, call_row.media_type, call_row.status, participant.participant_status,
    call_row.created_at
  from public.chat_call_participants participant
  join public.chat_calls call_row on call_row.id = participant.call_id
  where participant.user_id = (select auth.uid())
    and call_row.status in ('ringing', 'active')
  order by call_row.created_at desc
  limit 20;
$$;
revoke all on function public.read_my_chat_calls() from public, anon;
grant execute on function public.read_my_chat_calls() to authenticated;

create or replace function public.read_chat_inbox(result_limit integer default 100)
returns table (
  conversation_type text,
  conversation_id uuid,
  peer_id uuid,
  group_id uuid,
  title text,
  avatar_path text,
  last_message_id uuid,
  last_message_body text,
  last_message_media_path text,
  last_message_created_at timestamptz,
  unread_count bigint,
  pinned boolean
)
language sql stable security invoker set search_path = ''
as $$
  with direct_rows as (
    select
      case when message.sender_id = (select auth.uid()) then message.receiver_id else message.sender_id end as peer_id,
      message.id, message.body, message.media_path, message.created_at,
      row_number() over (
        partition by case when message.sender_id = (select auth.uid()) then message.receiver_id else message.sender_id end
        order by message.created_at desc, message.id desc
      ) as rank
    from public.messages message
    where message.sender_id = (select auth.uid()) or message.receiver_id = (select auth.uid())
  ),
  direct_unread as (
    select message.sender_id as peer_id, count(*) as unread_count
    from public.messages message
    where message.receiver_id = (select auth.uid()) and message.read_at is null
    group by message.sender_id
  ),
  group_latest as (
    select message.*, row_number() over (
      partition by message.group_id order by message.created_at desc, message.id desc
    ) as rank
    from public.chat_group_messages message
    where public.is_chat_group_member(message.group_id)
  ),
  group_unread as (
    select message.group_id, count(*) as unread_count
    from public.chat_group_message_receipts receipt
    join public.chat_group_messages message on message.id = receipt.message_id
    where receipt.user_id = (select auth.uid()) and receipt.seen_at is null
    group by message.group_id
  ),
  items as (
    select
      'direct'::text as conversation_type,
      friendship.friend_id as conversation_id,
      friendship.friend_id as peer_id,
      null::uuid as group_id,
      profile.display_name as title,
      profile.avatar_path as avatar_path,
      latest.id as last_message_id,
      latest.body as last_message_body,
      latest.media_path as last_message_media_path,
      latest.created_at as last_message_created_at,
      coalesce(unread.unread_count, 0)::bigint as unread_count,
      exists (
        select 1 from public.chat_pins pin
        where pin.user_id = (select auth.uid())
          and pin.conversation_type = 'direct'
          and pin.conversation_id = friendship.friend_id
      ) as pinned
    from public.friendships friendship
    join public.profiles profile on profile.id = friendship.friend_id
    left join direct_rows latest on latest.peer_id = friendship.friend_id and latest.rank = 1
    left join direct_unread unread on unread.peer_id = friendship.friend_id
    where friendship.user_id = (select auth.uid())
    union all
    select
      'group'::text,
      latest.group_id,
      null::uuid,
      latest.group_id,
      group_row.title,
      group_row.avatar_path,
      latest.id,
      latest.body,
      latest.media_path,
      latest.created_at,
      coalesce(unread.unread_count, 0)::bigint,
      exists (
        select 1 from public.chat_pins pin
        where pin.user_id = (select auth.uid())
          and pin.conversation_type = 'group'
          and pin.conversation_id = latest.group_id
      )
    from public.chat_group_members mine
    join public.chat_groups group_row on group_row.id = mine.group_id
    left join group_latest latest on latest.group_id = group_row.id and latest.rank = 1
    left join group_unread unread on unread.group_id = group_row.id
    where mine.user_id = (select auth.uid())
  )
  select * from items
  order by pinned desc, last_message_created_at desc nulls last
  limit greatest(1, least(result_limit, 200));
$$;
revoke all on function public.read_chat_inbox(integer) from public, anon;
grant execute on function public.read_chat_inbox(integer) to authenticated;

drop policy if exists "Signed-in members can read shared media" on storage.objects;
create policy "Signed-in members can read shared media" on storage.objects
for select to authenticated
using (
  bucket_id = 'moments'
  and (
    (
      (storage.foldername(name))[2] = 'group-messages'
      and exists (
        select 1 from public.chat_group_members member
        where member.group_id::text = (storage.foldername(name))[3]
          and member.user_id = (select auth.uid())
      )
    )
    or (
      (storage.foldername(name))[2] is distinct from 'group-messages'
      and (
        (storage.foldername(name))[1] = (select auth.uid())::text
        or case
          when (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            then public.is_friend(((storage.foldername(name))[1])::uuid)
          else false
        end
      )
    )
  )
);

drop policy if exists "Members can read group avatars" on storage.objects;
create policy "Members can read group avatars" on storage.objects
for select to authenticated
using (
  bucket_id = 'moments'
  and (storage.foldername(name))[1] = 'group-avatars'
  and exists (
    select 1 from public.chat_group_members member
    where member.group_id::text = (storage.foldername(name))[2]
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Owners can manage group avatars" on storage.objects;
create policy "Owners can manage group avatars" on storage.objects
for all to authenticated
using (
  bucket_id = 'moments'
  and (storage.foldername(name))[1] = 'group-avatars'
  and exists (
    select 1 from public.chat_groups group_row
    where group_row.id::text = (storage.foldername(name))[2]
      and group_row.created_by = (select auth.uid())
  )
)
with check (
  bucket_id = 'moments'
  and (storage.foldername(name))[1] = 'group-avatars'
  and exists (
    select 1 from public.chat_groups group_row
    where group_row.id::text = (storage.foldername(name))[2]
      and group_row.created_by = (select auth.uid())
  )
);

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array[
      'chat_message_reactions',
      'chat_group_message_reactions',
      'chat_group_message_receipts',
      'chat_pins',
      'chat_groups',
      'chat_calls',
      'chat_call_participants'
    ] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', table_name);
      end if;
    end loop;
  end if;
end
$$;

commit;
