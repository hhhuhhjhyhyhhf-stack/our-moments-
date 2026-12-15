create extension if not exists pgcrypto;

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users(id) on delete set null,
  claimed_by uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
alter table public.invitations enable row level security;

create table public.space_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.space_admins enable row level security;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (length(btrim(display_name)) between 1 and 60),
  avatar_path text,
  cover_path text,
  bio text not null default '' check (length(bio) <= 240),
  created_at timestamptz not null default now()
);

create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  created_at timestamptz not null default now(),
  unique (sender_id, receiver_id),
  check (sender_id <> receiver_id)
);

create table public.friendships (
  user_id uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

create table public.albums (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 100),
  description text not null default '' check (length(description) <= 1000),
  cover_post_id uuid,
  created_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  album_id uuid references public.albums(id) on delete set null,
  caption text not null default '' check (length(caption) <= 140),
  album text not null default '' check (length(album) <= 60),
  location text not null default '' check (length(location) <= 80),
  face_tags jsonb not null default '[]'::jsonb check (
    case
      when jsonb_typeof(face_tags) = 'array'
        then jsonb_array_length(face_tags) <= 20 and octet_length(face_tags::text) <= 6000
      else false
    end
  ),
  media_type text not null check (media_type in ('image','video')),
  taken_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.albums add constraint albums_cover_post_fk
  foreign key (cover_post_id) references public.posts(id) on delete set null;

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);

create table public.likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('friend_request','like','comment')),
  post_id uuid references public.posts(id) on delete cascade,
  friend_request_id uuid references public.friend_requests(id) on delete cascade,
  comment_id uuid references public.comments(id) on delete set null,
  comment_excerpt text check (length(comment_excerpt) <= 500),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (recipient_id <> actor_id),
  check (
    (kind = 'friend_request' and friend_request_id is not null and post_id is null and comment_id is null)
    or (kind = 'like' and friend_request_id is null and post_id is not null and comment_id is null)
    or (kind = 'comment' and friend_request_id is null and post_id is not null)
  )
);
create index notifications_recipient_created_idx on public.notifications(recipient_id, created_at desc);

create table public.saved_posts (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.memory_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table public.memory_collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null default now()
);

create table public.memory_collection_items (
  collection_id uuid not null references public.memory_collections(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (collection_id, post_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '' check (length(body) <= 4000),
  media_path text check (
    media_path is null
    or media_path ~ ('^' || sender_id::text || '/messages/[0-9a-f-]+[.](jpeg|png|webp|gif|mp4|quicktime|m4a|webm|ogg)$')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender_id <> receiver_id),
  check (btrim(body) <> '' or media_path is not null)
);

create table public.security_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  created_at timestamptz not null default now()
);
alter table public.security_audit_log enable row level security;
revoke all on table public.security_audit_log from public, anon, authenticated;
grant select on table public.security_audit_log to authenticated;
create index security_audit_actor_action_idx on public.security_audit_log(actor_id, action, created_at desc);

create or replace function public.protect_friend_request_participants()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.sender_id is distinct from old.sender_id or new.receiver_id is distinct from old.receiver_id then
    raise exception 'Friend request participants cannot be changed.';
  end if;
  if old.status <> 'pending' or new.status not in ('accepted','declined') then
    raise exception 'This friend request has already been handled.';
  end if;
  return new;
end;
$$;

create trigger friend_request_participants_immutable
before update on public.friend_requests
for each row execute function public.protect_friend_request_participants();
revoke all on function public.protect_friend_request_participants() from public, anon, authenticated;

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
  if new.body is distinct from old.body then new.updated_at := now(); end if;
  return new;
end;
$$;

create trigger message_content_immutable
before update on public.messages
for each row execute function public.protect_message_content();
revoke all on function public.protect_message_content() from public, anon, authenticated;

create index posts_created_at_idx on public.posts(created_at desc);
create index posts_user_id_idx on public.posts(user_id);
create index comments_post_id_idx on public.comments(post_id, created_at);
create index messages_pair_idx on public.messages(sender_id, receiver_id, created_at);

create or replace function public.is_friend(other_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.friendships
    where user_id = (select auth.uid()) and friend_id = other_user
  );
$$;

create or replace function public.is_space_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.space_admins where user_id = (select auth.uid()));
$$;

revoke all on function public.is_friend(uuid) from public, anon;
grant execute on function public.is_friend(uuid) to authenticated;
revoke all on function public.is_space_admin() from public, anon;
grant execute on function public.is_space_admin() to authenticated;

create policy "Admins can inspect security activity" on public.security_audit_log
for select to authenticated using (public.is_space_admin());

create or replace function public.audit_and_limit_action()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  action_name text := tg_argv[0];
  actor uuid;
  limit_count integer;
  limit_window interval;
  recent_count integer;
begin
  case action_name
    when 'post' then actor := new.user_id; limit_count := 10; limit_window := interval '1 hour';
    when 'comment' then actor := new.user_id; limit_count := 30; limit_window := interval '1 hour';
    when 'friend_request' then actor := new.sender_id; limit_count := 10; limit_window := interval '1 hour';
    when 'message' then actor := new.sender_id; limit_count := 30; limit_window := interval '1 minute';
    when 'invitation' then actor := new.created_by; limit_count := 10; limit_window := interval '1 hour';
    else raise exception 'Unsupported action limit.';
  end case;

  if actor is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || action_name, 0));
  select count(*) into recent_count
  from public.security_audit_log
  where actor_id = actor and action = action_name and created_at >= now() - limit_window;

  if recent_count >= limit_count then
    raise exception 'Rate limit reached for this action. Please try again later.';
  end if;

  insert into public.security_audit_log (actor_id, action) values (actor, action_name);
  return new;
end;
$$;
revoke all on function public.audit_and_limit_action() from public, anon, authenticated;

create trigger posts_rate_limit after insert on public.posts
for each row execute function public.audit_and_limit_action('post');
create trigger comments_rate_limit after insert on public.comments
for each row execute function public.audit_and_limit_action('comment');
create trigger friend_requests_rate_limit after insert on public.friend_requests
for each row execute function public.audit_and_limit_action('friend_request');
create trigger messages_rate_limit after insert on public.messages
for each row execute function public.audit_and_limit_action('message');
create trigger invitations_rate_limit after insert on public.invitations
for each row execute function public.audit_and_limit_action('invitation');

create or replace function public.create_activity_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  notification_kind text := tg_argv[0];
  actor uuid;
  recipient uuid;
  target_post uuid;
  target_request uuid;
  target_comment uuid;
  excerpt text;
begin
  if notification_kind = 'friend_request' then
    actor := new.sender_id;
    recipient := new.receiver_id;
    target_request := new.id;
  elsif notification_kind in ('like','comment') then
    actor := new.user_id;
    target_post := new.post_id;
    if notification_kind = 'comment' then
      target_comment := new.id;
      excerpt := left(btrim(new.body), 180);
    end if;
    select user_id into recipient from public.posts where id = target_post;
  else
    raise exception 'Unsupported notification type.';
  end if;

  if recipient is not null and recipient is distinct from actor then
    insert into public.notifications (
      recipient_id, actor_id, kind, post_id, friend_request_id, comment_id, comment_excerpt
    ) values (
      recipient, actor, notification_kind, target_post, target_request, target_comment, excerpt
    );
  end if;
  return new;
end;
$$;
revoke all on function public.create_activity_notification() from public, anon, authenticated;

create trigger friend_requests_notify after insert on public.friend_requests
for each row execute function public.create_activity_notification('friend_request');
create trigger likes_notify after insert on public.likes
for each row execute function public.create_activity_notification('like');
create trigger comments_notify after insert on public.comments
for each row execute function public.create_activity_notification('comment');

insert into public.notifications (recipient_id, actor_id, kind, friend_request_id, created_at)
select receiver_id, sender_id, 'friend_request', id, created_at
from public.friend_requests request
where status = 'pending'
  and not exists (
    select 1 from public.notifications notification
    where notification.friend_request_id = request.id
  );

create or replace function public.create_invitation()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  invitation_code text := encode(extensions.gen_random_bytes(18), 'hex');
begin
  if (select auth.uid()) is null or not public.is_space_admin() then
    raise exception 'Only a space administrator can create invitations.';
  end if;
  insert into public.invitations (code_hash, created_by)
  values (encode(extensions.digest(invitation_code, 'sha256'), 'hex'), (select auth.uid()));
  return invitation_code;
end;
$$;

revoke all on function public.create_invitation() from public, anon;
grant execute on function public.create_invitation() to authenticated;

create or replace function public.remove_friendship(other_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.is_friend(other_user) then
    raise exception 'You can only remove an existing friend.';
  end if;
  delete from public.friendships
    where (user_id = (select auth.uid()) and friend_id = other_user)
       or (user_id = other_user and friend_id = (select auth.uid()));
end;
$$;

revoke all on function public.remove_friendship(uuid) from public, anon;
grant execute on function public.remove_friendship(uuid) to authenticated;

create or replace function public.send_friend_request(target_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or target_user = (select auth.uid()) then
    raise exception 'Choose another member of your private space.';
  end if;
  if not exists (select 1 from public.profiles where id = target_user) then
    raise exception 'This member could not be found.';
  end if;
  if public.is_friend(target_user) then
    raise exception 'You are already friends.';
  end if;
  if exists (
    select 1 from public.friend_requests
    where sender_id = target_user and receiver_id = (select auth.uid()) and status = 'pending'
  ) then
    raise exception 'This member has already sent you a friend request.';
  end if;
  if exists (
    select 1 from public.friend_requests
    where sender_id = (select auth.uid()) and receiver_id = target_user and status = 'pending'
  ) then
    raise exception 'A request to this member is already pending.';
  end if;
  delete from public.friend_requests
    where sender_id = (select auth.uid()) and receiver_id = target_user and status in ('accepted','declined');
  insert into public.friend_requests (sender_id, receiver_id)
  values ((select auth.uid()), target_user);
end;
$$;

revoke all on function public.send_friend_request(uuid) from public, anon;
grant execute on function public.send_friend_request(uuid) to authenticated;

create or replace function public.read_conversation(other_user uuid, page_size integer default 200)
returns setof public.messages
language sql stable security invoker set search_path = ''
as $$
  select *
  from public.messages
  where (
    (sender_id = (select auth.uid()) and receiver_id = other_user)
    or (sender_id = other_user and receiver_id = (select auth.uid()))
  )
  order by created_at asc
  limit greatest(1, least(page_size, 200));
$$;

revoke all on function public.read_conversation(uuid, integer) from public, anon;
grant execute on function public.read_conversation(uuid, integer) to authenticated;

create or replace function public.accept_friend_request()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    insert into public.friendships (user_id, friend_id) values (new.sender_id, new.receiver_id), (new.receiver_id, new.sender_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger friend_request_accepted
after update of status on public.friend_requests
for each row execute function public.accept_friend_request();
revoke all on function public.accept_friend_request() from public, anon, authenticated;

create or replace function public.create_invited_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  invite_code text := new.raw_user_meta_data ->> 'invite_code';
  invite_id uuid;
begin
  if invite_code is null or length(invite_code) < 8 then
    raise exception 'A valid invitation code is required to join this private space.';
  end if;
  select id into invite_id from public.invitations
    where code_hash = encode(extensions.digest(invite_code, 'sha256'), 'hex') and claimed_by is null
    for update;
  if invite_id is null then
    raise exception 'This invitation code is invalid or has already been used.';
  end if;
  insert into public.profiles (id, display_name) values (
    new.id,
    coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 60), ''), left(split_part(new.email, '@', 1), 60))
  );
  update public.invitations set claimed_by = new.id, claimed_at = now() where id = invite_id;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.create_invited_profile();
revoke all on function public.create_invited_profile() from public, anon, authenticated;

-- Remove obsolete approval hooks left by older database setups. The app uses
-- invitations as the only signup approval mechanism.
drop trigger if exists on_auth_user_signup_approval on auth.users;
drop function if exists public.handle_new_signup_approval();

alter table public.profiles enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.albums enable row level security;
alter table public.posts enable row level security;
alter table public.comments enable row level security;
alter table public.likes enable row level security;
alter table public.saved_posts enable row level security;
alter table public.memory_notes enable row level security;
alter table public.memory_collections enable row level security;
alter table public.memory_collection_items enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;

grant select on table public.friendships to authenticated;
grant select, update on table public.friend_requests to authenticated;
grant select on table public.albums to authenticated;
grant select, insert, delete on table public.messages to authenticated;
grant update (body, read_at) on table public.messages to authenticated;
revoke all on table public.notifications from public, anon, authenticated;
grant select on table public.notifications to authenticated;
grant update (read_at) on table public.notifications to authenticated;

create policy "Profiles are visible to signed-in members" on public.profiles for select to authenticated using (true);
create policy "Members can update their profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "Members can read online presence" on realtime.messages for select to authenticated using (
  realtime.topic() = 'online-members'
);
create policy "Members can publish online presence" on realtime.messages for insert to authenticated with check (
  realtime.topic() = 'online-members'
);
create policy "Members can read their friend links" on public.friendships for select to authenticated using (user_id = (select auth.uid()) or friend_id = (select auth.uid()));
create policy "Request participants can read" on public.friend_requests for select to authenticated using (sender_id = (select auth.uid()) or receiver_id = (select auth.uid()));
create policy "Receivers can respond to requests" on public.friend_requests for update to authenticated using (receiver_id = (select auth.uid())) with check (receiver_id = (select auth.uid()));
create policy "Friend requests can be withdrawn by sender" on public.friend_requests for delete to authenticated using (sender_id = (select auth.uid()) or receiver_id = (select auth.uid()));
create policy "Friends can read shared albums" on public.albums for select to authenticated using (owner_id = (select auth.uid()) or public.is_friend(owner_id));
create policy "Members can create their albums" on public.albums for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "Owners can update albums" on public.albums for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Owners can delete albums" on public.albums for delete to authenticated using (owner_id = (select auth.uid()));
create policy "Friends can read shared posts" on public.posts for select to authenticated using (user_id = (select auth.uid()) or public.is_friend(user_id));
create policy "Members can share posts" on public.posts for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Owners can update posts" on public.posts for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owners can remove posts" on public.posts for delete to authenticated using (user_id = (select auth.uid()));
create policy "Members can read post comments" on public.comments for select to authenticated using (exists (select 1 from public.posts where id = post_id));
create policy "Members can comment on shared posts" on public.comments for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.posts where id = post_id));
create policy "Authors can remove their comments" on public.comments for delete to authenticated using (user_id = (select auth.uid()));
create policy "Members can read reactions" on public.likes for select to authenticated using (exists (select 1 from public.posts where id = post_id));
create policy "Members can react to shared posts" on public.likes for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.posts where id = post_id));
create policy "Members can remove their reactions" on public.likes for delete to authenticated using (user_id = (select auth.uid()));
create policy "Recipients can read their notifications" on public.notifications for select to authenticated using (recipient_id = (select auth.uid()));
create policy "Recipients can mark notifications read" on public.notifications for update to authenticated using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));
create policy "Members manage their saved moments" on public.saved_posts for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.memory_notes, public.memory_collections, public.memory_collection_items to authenticated;
create policy "Members manage their private memory notes" on public.memory_notes for all to authenticated
using (user_id = (select auth.uid()))
with check (
  user_id = (select auth.uid())
  and exists (select 1 from public.posts where id = post_id)
);
create policy "Members manage their private memory collections" on public.memory_collections for all to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));
create policy "Members manage items in their private collections" on public.memory_collection_items for all to authenticated
using (
  exists (select 1 from public.memory_collections where id = collection_id and owner_id = (select auth.uid()))
)
with check (
  exists (select 1 from public.memory_collections where id = collection_id and owner_id = (select auth.uid()))
  and exists (select 1 from public.posts where id = post_id)
);
create policy "Conversation participants can read messages" on public.messages for select to authenticated using (sender_id = (select auth.uid()) or receiver_id = (select auth.uid()));
create policy "Friends can send private messages" on public.messages for insert to authenticated with check (sender_id = (select auth.uid()) and public.is_friend(receiver_id));
create policy "Senders can edit their own messages" on public.messages for update to authenticated using (sender_id = (select auth.uid())) with check (sender_id = (select auth.uid()));
create policy "Recipients can mark messages read" on public.messages for update to authenticated using (receiver_id = (select auth.uid())) with check (receiver_id = (select auth.uid()));
create policy "Senders can remove messages" on public.messages for delete to authenticated using (sender_id = (select auth.uid()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
     ) then
    execute 'alter publication supabase_realtime add table public.messages';
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
     ) then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('moments', 'moments', false, 52428800, array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','audio/webm','audio/mp4','audio/ogg'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = excluded.allowed_mime_types;

create policy "Signed-in members can read shared media" on storage.objects for select to authenticated
using (
  bucket_id = 'moments'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or public.is_friend(((storage.foldername(name))[1])::uuid)
  )
);
create policy "Members can upload to their own folder" on storage.objects for insert to authenticated
with check (bucket_id = 'moments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Members can update their own media" on storage.objects for update to authenticated
using (bucket_id = 'moments' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'moments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Members can delete their own media" on storage.objects for delete to authenticated
using (bucket_id = 'moments' and (storage.foldername(name))[1] = (select auth.uid())::text);
