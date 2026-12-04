create table if not exists public.notifications (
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

create index if not exists notifications_recipient_created_idx
  on public.notifications(recipient_id, created_at desc);

alter table public.notifications enable row level security;
revoke all on table public.notifications from public, anon, authenticated;
grant select on table public.notifications to authenticated;
grant update (read_at) on table public.notifications to authenticated;

drop policy if exists "Recipients can read their notifications" on public.notifications;
create policy "Recipients can read their notifications"
on public.notifications
for select
to authenticated
using (recipient_id = (select auth.uid()));

drop policy if exists "Recipients can mark notifications read" on public.notifications;
create policy "Recipients can mark notifications read"
on public.notifications
for update
to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));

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

drop trigger if exists friend_requests_notify on public.friend_requests;
create trigger friend_requests_notify after insert on public.friend_requests
for each row execute function public.create_activity_notification('friend_request');

drop trigger if exists likes_notify on public.likes;
create trigger likes_notify after insert on public.likes
for each row execute function public.create_activity_notification('like');

drop trigger if exists comments_notify on public.comments;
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

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'notifications'
     ) then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;
