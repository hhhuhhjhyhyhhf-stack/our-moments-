alter table public.posts
  add column if not exists face_tags jsonb not null default '[]'::jsonb
  check (
    case
      when jsonb_typeof(face_tags) = 'array'
        then jsonb_array_length(face_tags) <= 20 and octet_length(face_tags::text) <= 6000
      else false
    end
  );
