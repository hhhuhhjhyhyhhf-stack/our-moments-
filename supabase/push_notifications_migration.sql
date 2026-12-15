create table if not exists public.push_subscriptions (
  endpoint text primary key check (length(endpoint) between 1 and 2048 and endpoint like 'https://%'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subscription jsonb not null check (
    jsonb_typeof(subscription) = 'object'
    and subscription ->> 'endpoint' = endpoint
    and jsonb_typeof(subscription -> 'keys') = 'object'
    and subscription -> 'keys' ? 'p256dh'
    and subscription -> 'keys' ? 'auth'
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, update, delete on public.push_subscriptions to service_role;

drop policy if exists "Members manage their own push subscriptions" on public.push_subscriptions;
create policy "Members manage their own push subscriptions"
on public.push_subscriptions for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create table if not exists public.push_events (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('message', 'like', 'comment')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  processed_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0)
);

create index if not exists push_events_pending_idx
  on public.push_events(created_at)
  where processed_at is null;
create index if not exists push_events_recipient_idx on public.push_events(recipient_id, created_at desc);
alter table public.push_events enable row level security;
revoke all on public.push_events from public, anon, authenticated;
grant select on public.push_events to authenticated;
grant select, update, delete on public.push_events to service_role;

drop policy if exists "Members can read their own push events" on public.push_events;
create policy "Members can read their own push events"
on public.push_events for select to authenticated
using (recipient_id = (select auth.uid()));

create or replace function public.claim_push_events(batch_size integer default 50)
returns table(event_id uuid, recipient_id uuid, kind text, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_events
  where processed_at is not null and created_at < now() - interval '30 days';

  return query
  with ready_events as (
    select queued.id
    from public.push_events as queued
    where queued.processed_at is null
      and queued.attempts < 5
      and (queued.claimed_at is null or queued.claimed_at < now() - interval '2 minutes')
    order by queued.created_at
    limit least(greatest(coalesce(batch_size, 50), 1), 100)
    for update skip locked
  )
  update public.push_events as queued
  set claimed_at = now(), attempts = queued.attempts + 1
  from ready_events
  where queued.id = ready_events.id
  returning queued.id, queued.recipient_id, queued.kind, queued.attempts;
end;
$$;
revoke all on function public.claim_push_events(integer) from public, anon, authenticated;
grant execute on function public.claim_push_events(integer) to service_role;

create or replace function public.queue_push_event_from_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind in ('like', 'comment') then
    insert into public.push_events(recipient_id, kind)
    values (new.recipient_id, new.kind);
  end if;
  return new;
end;
$$;
revoke all on function public.queue_push_event_from_notification() from public, anon, authenticated;

create or replace function public.queue_push_event_from_direct_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.push_events(recipient_id, kind)
  values (new.receiver_id, 'message');
  return new;
end;
$$;
revoke all on function public.queue_push_event_from_direct_message() from public, anon, authenticated;

create or replace function public.queue_push_events_from_group_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.push_events(recipient_id, kind)
  select member.user_id, 'message'
  from public.chat_group_members as member
  where member.group_id = new.group_id
    and member.user_id <> new.sender_id;
  return new;
end;
$$;
revoke all on function public.queue_push_events_from_group_message() from public, anon, authenticated;

drop trigger if exists notifications_queue_push on public.notifications;
create trigger notifications_queue_push
after insert on public.notifications
for each row execute function public.queue_push_event_from_notification();

drop trigger if exists messages_queue_push on public.messages;
create trigger messages_queue_push
after insert on public.messages
for each row execute function public.queue_push_event_from_direct_message();

drop trigger if exists group_messages_queue_push on public.chat_group_messages;
create trigger group_messages_queue_push
after insert on public.chat_group_messages
for each row execute function public.queue_push_events_from_group_message();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'push_events'
     ) then
    execute 'alter publication supabase_realtime add table public.push_events';
  end if;
end $$;
