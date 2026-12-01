-- One-time signup approval workflow for Our Moments.
-- Run this file in Supabase SQL Editor.

create table if not exists public.signup_approvals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  review_note text not null default '' check (length(review_note) <= 500)
);

alter table public.signup_approvals enable row level security;

create or replace function public.is_signup_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select coalesce(lower((select auth.jwt() ->> 'email')) = 'iberrehal39@gmail.com', false);
$$;

revoke all on function public.is_signup_admin() from public, anon, authenticated;
grant execute on function public.is_signup_admin() to authenticated;

create or replace function public.handle_new_signup_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  insert into public.signup_approvals (user_id, email, status)
  values (new.id, coalesce(lower(new.email), ''), 'pending')
  on conflict (user_id) do update
    set email = excluded.email;
  return new;
end;
$$;

revoke all on function public.handle_new_signup_approval() from public, anon, authenticated;

drop trigger if exists on_auth_user_signup_approval on auth.users;
create trigger on_auth_user_signup_approval
after insert on auth.users
for each row execute function public.handle_new_signup_approval();

create or replace function public.list_pending_signup_approvals()
returns setof public.signup_approvals
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select *
  from public.signup_approvals
  where public.is_signup_admin()
  order by requested_at asc;
$$;

revoke all on function public.list_pending_signup_approvals() from public, anon;
grant execute on function public.list_pending_signup_approvals() to authenticated;

create or replace function public.review_signup_approval(target_user uuid, next_status text, note text default '')
returns void
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if not public.is_signup_admin() then
    raise exception 'Only the space administrator can review signup requests.';
  end if;

  if target_user is null then
    raise exception 'A target user is required.';
  end if;

  if next_status not in ('approved', 'rejected') then
    raise exception 'Status must be approved or rejected.';
  end if;

  update public.signup_approvals
  set status = next_status,
      reviewed_at = now(),
      reviewed_by = auth.uid(),
      review_note = left(coalesce(note, ''), 500)
  where user_id = target_user;

  if not found then
    raise exception 'Signup request not found.';
  end if;
end;
$$;

revoke all on function public.review_signup_approval(uuid, text, text) from public, anon;
grant execute on function public.review_signup_approval(uuid, text, text) to authenticated;

create or replace function public.my_signup_status()
returns text
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select status
  from public.signup_approvals
  where user_id = auth.uid()
  limit 1;
$$;

revoke all on function public.my_signup_status() from public, anon;
grant execute on function public.my_signup_status() to authenticated;

drop policy if exists "Admin can review signup approvals" on public.signup_approvals;
create policy "Admin can review signup approvals"
on public.signup_approvals
for all
to authenticated
using (public.is_signup_admin())
with check (public.is_signup_admin());

drop policy if exists "Users can read their signup status" on public.signup_approvals;
create policy "Users can read their signup status"
on public.signup_approvals
for select
to authenticated
using (user_id = auth.uid());

-- Backfill all users that existed before this migration as approved.
insert into public.signup_approvals (user_id, email, status, reviewed_at)
select id, coalesce(lower(email), ''), 'approved', now()
from auth.users
on conflict (user_id) do update
set email = excluded.email,
    status = case
      when public.signup_approvals.status = 'pending' then public.signup_approvals.status
      else public.signup_approvals.status
    end;

-- Do not block existing users in a migration; configure the frontend gate below.
