grant select on table public.albums to authenticated;
grant select, insert, delete on table public.messages to authenticated;
grant update (body, read_at) on table public.messages to authenticated;
