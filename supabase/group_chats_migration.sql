create table public.chat_groups (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 60),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.chat_group_members (
  group_id uuid not null references public.chat_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.chat_group_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.chat_groups(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '' check (length(body) <= 4000),
  media_path text check (
    media_path is null
    or media_path ~ (
      '^' || sender_id::text || '/group-messages/' || group_id::text
      || '/[0-9a-f-]+[.](jpeg|png|webp|gif|mp4|quicktime|m4a|webm|ogg)$'
    )
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (btrim(body) <> '' or media_path is not null)
);

create index chat_group_members_user_idx on public.chat_group_members(user_id, group_id);
create index chat_group_messages_conversation_idx on public.chat_group_messages(group_id, created_at);

alter table public.chat_groups enable row level security;
alter table public.chat_group_members enable row level security;
alter table public.chat_group_messages enable row level security;

grant select on public.chat_groups, public.chat_group_members, public.chat_group_messages to authenticated;
grant insert, delete on public.chat_group_messages to authenticated;
grant update (body) on public.chat_group_messages to authenticated;
revoke insert, update, delete on public.chat_groups, public.chat_group_members from public, anon, authenticated;

create or replace function public.is_chat_group_member(target_group uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.chat_group_members
    where group_id = target_group and user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_chat_group_member(uuid) from public, anon;
grant execute on function public.is_chat_group_member(uuid) to authenticated;

create or replace function public.create_chat_group(group_title text, member_ids uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  new_group uuid;
begin
  if actor is null then
    raise exception 'Sign in to create a group.';
  end if;
  if group_title is null or length(btrim(group_title)) not between 1 and 60 then
    raise exception 'Group names must be between 1 and 60 characters.';
  end if;
  if member_ids is null or cardinality(member_ids) < 1 or cardinality(member_ids) > 29 then
    raise exception 'Choose between 1 and 29 friends for your group.';
  end if;
  if cardinality(member_ids) <> (select count(distinct member_id) from unnest(member_ids) as selected(member_id))
     or actor = any(member_ids) then
    raise exception 'Choose each friend only once.';
  end if;
  if exists (
    select 1 from unnest(member_ids) as selected(member_id)
    where not public.is_friend(selected.member_id)
  ) then
    raise exception 'Groups can include only your accepted friends.';
  end if;

  insert into public.chat_groups (title, created_by)
  values (btrim(group_title), actor)
  returning id into new_group;

  insert into public.chat_group_members (group_id, user_id, role)
  values (new_group, actor, 'owner');
  insert into public.chat_group_members (group_id, user_id)
  select new_group, selected.member_id
  from unnest(member_ids) as selected(member_id);

  return new_group;
end;
$$;
revoke all on function public.create_chat_group(text, uuid[]) from public, anon;
grant execute on function public.create_chat_group(text, uuid[]) to authenticated;

create or replace function public.add_chat_group_members(target_group uuid, member_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  group_owner uuid;
  existing_members integer;
begin
  select created_by into group_owner
  from public.chat_groups
  where id = target_group
  for update;

  if actor is null or group_owner is distinct from actor then
    raise exception 'Only the group creator can add members.';
  end if;
  if member_ids is null or cardinality(member_ids) < 1 then
    raise exception 'Choose at least one friend to add.';
  end if;
  if cardinality(member_ids) <> (select count(distinct member_id) from unnest(member_ids) as selected(member_id))
     or actor = any(member_ids) then
    raise exception 'Choose each friend only once.';
  end if;
  if exists (
    select 1
    from unnest(member_ids) as selected(member_id)
    where not public.is_friend(selected.member_id)
       or exists (
         select 1 from public.chat_group_members
         where group_id = target_group and user_id = selected.member_id
       )
  ) then
    raise exception 'Choose only new, accepted friends.';
  end if;

  select count(*) into existing_members
  from public.chat_group_members
  where group_id = target_group;
  if existing_members + cardinality(member_ids) > 30 then
    raise exception 'Groups can have up to 30 members.';
  end if;

  insert into public.chat_group_members (group_id, user_id)
  select target_group, selected.member_id
  from unnest(member_ids) as selected(member_id);
end;
$$;
revoke all on function public.add_chat_group_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_chat_group_members(uuid, uuid[]) to authenticated;

create policy "Group members can read their groups" on public.chat_groups
for select to authenticated
using (public.is_chat_group_member(id));

create policy "Group members can see their membership" on public.chat_group_members
for select to authenticated
using (public.is_chat_group_member(group_id));

create policy "Group members can read group messages" on public.chat_group_messages
for select to authenticated
using (public.is_chat_group_member(group_id));

create policy "Group members can send messages" on public.chat_group_messages
for insert to authenticated
with check (sender_id = (select auth.uid()) and public.is_chat_group_member(group_id));

create policy "Authors can edit their group messages" on public.chat_group_messages
for update to authenticated
using (sender_id = (select auth.uid()) and public.is_chat_group_member(group_id))
with check (sender_id = (select auth.uid()) and public.is_chat_group_member(group_id));

create policy "Authors can delete their group messages" on public.chat_group_messages
for delete to authenticated
using (sender_id = (select auth.uid()) and public.is_chat_group_member(group_id));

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
  if new.body is distinct from old.body then new.updated_at := now(); end if;
  return new;
end;
$$;
create trigger chat_group_message_content_immutable
before update on public.chat_group_messages
for each row execute function public.protect_chat_group_message();
revoke all on function public.protect_chat_group_message() from public, anon, authenticated;

create trigger chat_group_messages_rate_limit after insert on public.chat_group_messages
for each row execute function public.audit_and_limit_action('message');

drop policy if exists "Signed-in members can read shared media" on storage.objects;
create policy "Signed-in members can read shared media" on storage.objects
for select to authenticated
using (
  bucket_id = 'moments'
  and (
    (
      (storage.foldername(name))[2] = 'group-messages'
      and exists (
        select 1 from public.chat_group_members
        where group_id::text = (storage.foldername(name))[3]
          and user_id = (select auth.uid())
      )
    )
    or (
      (storage.foldername(name))[2] is distinct from 'group-messages'
      and (
        (storage.foldername(name))[1] = (select auth.uid())::text
        or public.is_friend(((storage.foldername(name))[1])::uuid)
      )
    )
  )
);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'chat_group_messages'
     ) then
    execute 'alter publication supabase_realtime add table public.chat_group_messages';
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'chat_group_members'
     ) then
    execute 'alter publication supabase_realtime add table public.chat_group_members';
  end if;
end
$$;
