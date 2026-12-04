grant select on table public.friendships to authenticated;
grant select, update on table public.friend_requests to authenticated;

drop policy if exists "Members can read their friend links" on public.friendships;
create policy "Members can read their friend links"
on public.friendships
for select
to authenticated
using (
  user_id = (select auth.uid())
  or friend_id = (select auth.uid())
);

drop policy if exists "Request participants can read" on public.friend_requests;
create policy "Request participants can read"
on public.friend_requests
for select
to authenticated
using (
  sender_id = (select auth.uid())
  or receiver_id = (select auth.uid())
);
