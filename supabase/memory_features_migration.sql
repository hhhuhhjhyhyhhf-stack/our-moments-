create table if not exists public.memory_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists public.memory_collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 60),
  created_at timestamptz not null default now()
);

create table if not exists public.memory_collection_items (
  collection_id uuid not null references public.memory_collections(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (collection_id, post_id)
);

alter table public.memory_notes enable row level security;
alter table public.memory_collections enable row level security;
alter table public.memory_collection_items enable row level security;

grant select, insert, update, delete on public.memory_notes, public.memory_collections, public.memory_collection_items to authenticated;

create policy "Members manage their private memory notes" on public.memory_notes for all to authenticated
using (user_id = (select auth.uid()))
with check (
  user_id = (select auth.uid())
  and exists (select 1 from public.posts where id = post_id)
);

create policy "Members manage their private memory collections" on public.memory_collections for all to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create policy "Members manage items in their private collections" on public.memory_collection_items for all to authenticated
using (
  exists (select 1 from public.memory_collections where id = collection_id and owner_id = (select auth.uid()))
)
with check (
  exists (select 1 from public.memory_collections where id = collection_id and owner_id = (select auth.uid()))
  and exists (select 1 from public.posts where id = post_id)
);
