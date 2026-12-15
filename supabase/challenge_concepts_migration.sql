begin;

create table if not exists public.challenge_concepts (
  permanent_id text primary key check (permanent_id ~ '^concept_[0-9a-f]{24}$'),
  category text not null check (length(btrim(category)) between 2 and 80),
  primary_answer_ar text not null check (length(btrim(primary_answer_ar)) between 1 and 160),
  primary_answer_en text,
  alternative_answers jsonb not null default '[]'::jsonb,
  verification_status text not null default 'pending'
    check (verification_status in ('pending','approved','rejected')),
  approval_status text not null default 'pending'
    check (approval_status in ('pending','approved','rejected','archived')),
  official_image_id uuid,
  target_position boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  verified_at timestamptz,
  unique (category, primary_answer_ar)
);

create table if not exists public.challenge_concept_images (
  id uuid primary key default gen_random_uuid(),
  concept_id text not null references public.challenge_concepts(permanent_id)
    on update cascade on delete restrict,
  image_url text not null check (image_url ~ '^https://'),
  original_url text check (original_url is null or original_url ~ '^https://'),
  source_name text not null check (length(btrim(source_name)) between 1 and 120),
  source_url text not null check (source_url ~ '^https://'),
  creator text,
  creator_url text check (creator_url is null or creator_url ~ '^https://'),
  license text not null check (length(btrim(license)) between 1 and 80),
  license_url text check (license_url is null or license_url ~ '^https://'),
  attribution text,
  is_official boolean not null default false,
  active boolean not null default true,
  verification_status text not null default 'pending'
    check (verification_status in ('pending','approved','rejected')),
  approval_status text not null default 'pending'
    check (approval_status in ('pending','approved','rejected','archived')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists challenge_concept_official_one_active_idx
  on public.challenge_concept_images (concept_id)
  where is_official = true
    and active = true
    and verification_status = 'approved'
    and approval_status = 'approved';

create unique index if not exists challenge_concept_official_image_unique_idx
  on public.challenge_concepts (official_image_id)
  where official_image_id is not null;

alter table public.challenge_concepts
  add constraint challenge_concepts_official_image_fk
  foreign key (official_image_id)
  references public.challenge_concept_images(id)
  on delete set null;

create index if not exists challenge_concepts_status_category_idx
  on public.challenge_concepts (approval_status, verification_status, category);
create index if not exists challenge_concept_images_concept_status_idx
  on public.challenge_concept_images (concept_id, approval_status, verification_status);

alter table public.challenge_concepts enable row level security;
alter table public.challenge_concept_images enable row level security;

revoke all on public.challenge_concepts, public.challenge_concept_images from public, anon, authenticated;
grant all on public.challenge_concepts, public.challenge_concept_images to service_role;

create or replace function public.challenge_concept_set_official(
  p_concept_id text,
  p_image_id uuid
)
returns public.challenge_concepts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_image public.challenge_concept_images;
  v_concept public.challenge_concepts;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;

  select * into v_image
  from public.challenge_concept_images
  where id = p_image_id
    and concept_id = p_concept_id
    and active = true
    and approval_status = 'approved'
    and verification_status = 'approved';

  if v_image.id is null then
    raise exception 'The candidate is not approved, verified, and owned by this concept';
  end if;

  update public.challenge_concept_images
  set is_official = false,
      active = false,
      approval_status = 'archived',
      archived_at = coalesce(archived_at, now()),
      updated_at = now()
  where concept_id = p_concept_id
    and id <> p_image_id
    and is_official = true;

  update public.challenge_concept_images
  set is_official = true,
      active = true,
      approval_status = 'approved',
      verification_status = 'approved',
      updated_at = now()
  where id = p_image_id;

  update public.challenge_concepts
  set official_image_id = p_image_id,
      approval_status = 'approved',
      verification_status = 'approved',
      verified_at = coalesce(verified_at, now()),
      updated_at = now()
  where permanent_id = p_concept_id
  returning * into v_concept;

  if v_concept.permanent_id is null then
    raise exception 'Concept not found';
  end if;
  return v_concept;
end;
$$;

revoke all on function public.challenge_concept_set_official(text, uuid) from public, anon, authenticated;
grant execute on function public.challenge_concept_set_official(text, uuid) to service_role;

create or replace function public.challenge_concept_import_candidate(
  p_permanent_id text,
  p_category text,
  p_primary_answer_ar text,
  p_primary_answer_en text,
  p_alternative_answers jsonb,
  p_image_url text,
  p_original_url text,
  p_source_name text,
  p_source_url text,
  p_creator text,
  p_creator_url text,
  p_license text,
  p_license_url text,
  p_attribution text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_concept public.challenge_concepts;
  v_image uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_permanent_id !~ '^concept_[0-9a-f]{24}$'
    or p_category is null
    or length(btrim(p_primary_answer_ar)) = 0
    or p_image_url !~ '^https://'
    or p_source_url !~ '^https://'
    or p_license_url is null
    or p_license_url !~ '^https://' then
    raise exception 'Invalid concept, image, source, or license';
  end if;
  if jsonb_typeof(p_alternative_answers) <> 'array' then
    raise exception 'Alternative answers must be a JSON array';
  end if;

  select * into v_concept
  from public.challenge_concepts
  where permanent_id = p_permanent_id
     or (category = p_category and lower(btrim(primary_answer_ar)) = lower(btrim(p_primary_answer_ar)));

  if v_concept.permanent_id is not null then
    raise exception 'Duplicate concept; use challenge_concept_set_official for a replacement';
  end if;

  insert into public.challenge_concepts (
    permanent_id, category, primary_answer_ar, primary_answer_en,
    alternative_answers, verification_status, approval_status
  ) values (
    p_permanent_id, p_category, btrim(p_primary_answer_ar), p_primary_answer_en,
    p_alternative_answers, 'pending', 'pending'
  )
  returning * into v_concept;

  insert into public.challenge_concept_images (
    concept_id, image_url, original_url, source_name, source_url, creator,
    creator_url, license, license_url, attribution,
    is_official, active, verification_status, approval_status
  ) values (
    v_concept.permanent_id, p_image_url, p_original_url, p_source_name, p_source_url,
    p_creator, p_creator_url, p_license, p_license_url, p_attribution,
    false, true, 'pending', 'pending'
  )
  returning id into v_image;

  return v_image;
end;
$$;

revoke all on function public.challenge_concept_import_candidate(text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.challenge_concept_import_candidate(text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text) to service_role;

create or replace function public.challenge_concept_stats()
returns table (
  target_concepts integer,
  verified_approved_concepts bigint,
  remaining_concepts bigint,
  concepts_with_official_image bigint
)
language sql
security definer
set search_path = ''
as $$
  select
    5000,
    count(*) filter (
      where approval_status = 'approved'
        and verification_status = 'approved'
        and official_image_id is not null
    ),
    greatest(0, 5000 - count(*) filter (
      where approval_status = 'approved'
        and verification_status = 'approved'
        and official_image_id is not null
    )),
    count(*) filter (where official_image_id is not null)
  from public.challenge_concepts;
$$;

revoke all on function public.challenge_concept_stats() from public, anon, authenticated;
grant execute on function public.challenge_concept_stats() to service_role;

commit;
