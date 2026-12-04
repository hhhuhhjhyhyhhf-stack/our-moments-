drop policy if exists "Members can read online presence" on realtime.messages;
create policy "Members can read online presence"
on realtime.messages
for select
to authenticated
using (
  realtime.topic() = 'online-members'
);

drop policy if exists "Members can publish online presence" on realtime.messages;
create policy "Members can publish online presence"
on realtime.messages
for insert
to authenticated
with check (
  realtime.topic() = 'online-members'
);
