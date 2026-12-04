alter table public.messages
  add column if not exists updated_at timestamptz not null default now();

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

drop policy if exists "Senders can edit their own messages" on public.messages;
create policy "Senders can edit their own messages"
on public.messages
for update
to authenticated
using (sender_id = (select auth.uid()))
with check (sender_id = (select auth.uid()));

drop policy if exists "Senders can remove messages" on public.messages;
create policy "Senders can remove messages"
on public.messages
for delete
to authenticated
using (sender_id = (select auth.uid()));

revoke update on table public.messages from public, anon, authenticated;
grant select, insert, delete on table public.messages to authenticated;
grant update (body, read_at) on table public.messages to authenticated;
