drop policy if exists "Members can read online presence" on realtime.messages;
create policy "Members can read online presence"
on realtime.messages
for select
to authenticated
using (
  private = true
  and topic = 'online-members'
  and extension = 'presence'
  and exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
  )
);

drop policy if exists "Members can publish online presence" on realtime.messages;
create policy "Members can publish online presence"
on realtime.messages
for insert
to authenticated
with check (
  private = true
  and topic = 'online-members'
  and extension = 'presence'
  and exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
  )
);
