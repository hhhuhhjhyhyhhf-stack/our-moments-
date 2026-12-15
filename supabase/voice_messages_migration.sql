do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'messages'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%media_path%'
  loop
    execute format('alter table public.messages drop constraint %I', constraint_name);
  end loop;
end
$$;

alter table public.messages
  add constraint messages_media_path_check check (
    media_path is null
    or media_path ~ ('^' || sender_id::text || '/messages/[0-9a-f-]+[.](jpeg|png|webp|gif|mp4|quicktime|m4a|webm|ogg)$')
  );

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'chat_group_messages'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%media_path%'
  loop
    execute format('alter table public.chat_group_messages drop constraint %I', constraint_name);
  end loop;
end
$$;

alter table public.chat_group_messages
  add constraint chat_group_messages_media_path_check check (
    media_path is null
    or media_path ~ (
      '^' || sender_id::text || '/group-messages/' || group_id::text
      || '/[0-9a-f-]+[.](jpeg|png|webp|gif|mp4|quicktime|m4a|webm|ogg)$'
    )
  );

update storage.buckets as b
set allowed_mime_types = case
  when b.allowed_mime_types is null then null
  else (
    select array_agg(distinct mime_type order by mime_type)
    from unnest(
      b.allowed_mime_types || array['audio/webm', 'audio/mp4', 'audio/ogg']::text[]
    ) as accepted_types(mime_type)
  )
end
where b.id = 'moments';
