begin;

create table public.image_game_categories (
  id text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  name_ar text not null check (length(btrim(name_ar)) between 2 and 80),
  description_ar text not null default '' check (length(description_ar) <= 500),
  active boolean not null default true,
  allocation_target integer not null default 0 check (allocation_target >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

insert into public.image_game_categories (id, name_ar, sort_order) values
  ('flags', 'أعلام الدول', 1),
  ('animals', 'الحيوانات', 2),
  ('produce', 'الفواكه والخضروات', 3),
  ('transport', 'وسائل النقل', 4),
  ('sports', 'الرياضات', 5),
  ('landmarks', 'المباني والمعالم', 6),
  ('food', 'الأطعمة', 7),
  ('tools', 'الحرف والأدوات', 8),
  ('birds', 'الطيور', 9),
  ('marine-life', 'الكائنات البحرية', 10),
  ('clothing', 'الملابس', 11),
  ('toys', 'الألعاب', 12),
  ('film-tv', 'الأفلام والمسلسلات', 13),
  ('maps', 'الخرائط', 14),
  ('professions', 'المهن', 15)
on conflict (id) do nothing;

create table public.image_game_import_jobs (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null references auth.users(id) on delete cascade,
  file_name text not null check (length(btrim(file_name)) between 1 and 255),
  status text not null default 'validating' check (status in ('validating','completed','completed_with_errors','failed')),
  total_records integer not null default 0 check (total_records >= 0),
  imported_records integer not null default 0 check (imported_records >= 0),
  error_records integer not null default 0 check (error_records >= 0),
  report jsonb not null default '[]'::jsonb check (jsonb_typeof(report) = 'array'),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.image_game_images (
  id uuid primary key default gen_random_uuid(),
  category_id text not null references public.image_game_categories(id) on update cascade on delete restrict,
  main_answer_ar text not null check (length(btrim(main_answer_ar)) between 1 and 160),
  alternative_answers jsonb not null default '[]'::jsonb check (
    jsonb_typeof(alternative_answers) = 'array'
    and jsonb_array_length(alternative_answers) <= 30
  ),
  description_ar text not null default '' check (length(description_ar) <= 1000),
  scientific_name text check (scientific_name is null or length(scientific_name) <= 160),
  location_details text check (location_details is null or length(location_details) <= 240),
  image_url text,
  storage_path text,
  source_name text not null check (length(btrim(source_name)) between 1 and 120),
  source_url text not null check (source_url ~ '^https://'),
  creator text,
  creator_url text check (creator_url is null or creator_url ~ '^https://'),
  license text not null check (length(btrim(license)) between 1 and 80),
  license_url text check (license_url is null or license_url ~ '^https://'),
  attribution text,
  approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected')),
  imported_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  import_job_id uuid references public.image_game_import_jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((image_url is not null and image_url ~ '^https://') or storage_path is not null),
  unique (source_url, category_id, main_answer_ar)
);

create index image_game_images_approved_category_idx
  on public.image_game_images (category_id, id)
  where approval_status = 'approved';
create index image_game_images_status_created_idx
  on public.image_game_images (approval_status, created_at desc);
create index image_game_images_import_job_idx on public.image_game_images (import_job_id);

create table public.image_game_image_alternatives (
  image_id uuid not null references public.image_game_images(id) on delete cascade,
  answer_ar text not null check (length(btrim(answer_ar)) between 1 and 160),
  sort_order smallint not null default 0 check (sort_order >= 0),
  primary key (image_id, answer_ar)
);

create table public.image_game_permissions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.image_game_rooms (
  code text primary key check (code ~ '^[A-HJ-NP-Z2-9]{5}$'),
  host_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting','playing','paused','finished','closed')),
  team_a_name text not null default 'الفريق الأول' check (length(btrim(team_a_name)) between 1 and 40),
  team_b_name text not null default 'الفريق الثاني' check (length(btrim(team_b_name)) between 1 and 40),
  selected_category_ids text[] not null default '{}',
  state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index image_game_rooms_host_idx on public.image_game_rooms (host_user_id, created_at desc);
create index image_game_rooms_status_idx on public.image_game_rooms (status, updated_at desc);

create table public.image_game_players (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.image_game_rooms(code) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 1 and 40),
  team text not null check (team in ('A','B')),
  reconnect_token_hash text not null unique check (reconnect_token_hash ~ '^[0-9a-f]{64}$'),
  connected boolean not null default false,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index image_game_players_room_team_idx on public.image_game_players (room_code, team, created_at);

create table public.image_game_matches (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.image_game_rooms(code) on delete cascade,
  status text not null check (status in ('ready','playing','paused','finished','pool_exhausted')),
  selected_category_ids text[] not null default '{}',
  starting_team text check (starting_team in ('A','B')),
  active_team text check (active_team in ('A','B')),
  timers_ms jsonb not null default '{"A":45000,"B":45000}'::jsonb,
  correct_answers jsonb not null default '{"A":0,"B":0}'::jsonb,
  winner_team text check (winner_team in ('A','B')),
  image_count integer not null default 0 check (image_count >= 0),
  state jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index image_game_matches_room_idx on public.image_game_matches (room_code, created_at desc);

create table public.image_game_match_images (
  match_id uuid not null references public.image_game_matches(id) on delete cascade,
  image_id uuid not null references public.image_game_images(id) on delete restrict,
  sequence integer not null check (sequence > 0),
  action text not null check (action in ('initial','correct','change')),
  displayed_at timestamptz not null default now(),
  answer_snapshot jsonb not null,
  primary key (match_id, sequence),
  unique (match_id, image_id)
);

create table public.image_game_audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (length(btrim(action)) between 1 and 100),
  entity_type text not null check (length(btrim(entity_type)) between 1 and 80),
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index image_game_audit_actor_time_idx on public.image_game_audit_logs (actor_id, created_at desc);
create index image_game_audit_entity_idx on public.image_game_audit_logs (entity_type, entity_id, created_at desc);

alter table public.image_game_categories enable row level security;
alter table public.image_game_import_jobs enable row level security;
alter table public.image_game_images enable row level security;
alter table public.image_game_image_alternatives enable row level security;
alter table public.image_game_permissions enable row level security;
alter table public.image_game_rooms enable row level security;
alter table public.image_game_players enable row level security;
alter table public.image_game_matches enable row level security;
alter table public.image_game_match_images enable row level security;
alter table public.image_game_audit_logs enable row level security;

revoke all on public.image_game_categories, public.image_game_import_jobs, public.image_game_images,
  public.image_game_image_alternatives, public.image_game_permissions, public.image_game_rooms,
  public.image_game_players, public.image_game_matches, public.image_game_match_images,
  public.image_game_audit_logs from public, anon, authenticated;
grant all on public.image_game_categories, public.image_game_import_jobs, public.image_game_images,
  public.image_game_image_alternatives, public.image_game_permissions, public.image_game_rooms,
  public.image_game_players, public.image_game_matches, public.image_game_match_images,
  public.image_game_audit_logs to service_role;
grant usage, select on sequence public.image_game_audit_logs_id_seq to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'image-game-library',
  'image-game-library',
  false,
  20971520,
  array['image/jpeg','image/png','image/webp','image/avif']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.image_game_save_snapshot(
  p_room jsonb,
  p_players jsonb,
  p_match jsonb,
  p_history jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := p_room ->> 'code';
  v_match_id uuid;
  v_player jsonb;
  v_history jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required.';
  end if;
  if v_code is null or jsonb_typeof(p_players) <> 'array' or jsonb_typeof(p_history) <> 'array' then
    raise exception 'Invalid image-game snapshot.';
  end if;

  insert into public.image_game_rooms (
    code, host_user_id, status, team_a_name, team_b_name, selected_category_ids, state, updated_at
  ) values (
    v_code,
    (p_room ->> 'host_user_id')::uuid,
    p_room ->> 'status',
    p_room ->> 'team_a_name',
    p_room ->> 'team_b_name',
    array(select jsonb_array_elements_text(coalesce(p_room -> 'selected_category_ids', '[]'::jsonb))),
    coalesce(p_room -> 'state', '{}'::jsonb),
    now()
  )
  on conflict (code) do update set
    status = excluded.status,
    team_a_name = excluded.team_a_name,
    team_b_name = excluded.team_b_name,
    selected_category_ids = excluded.selected_category_ids,
    state = excluded.state,
    updated_at = now()
  where public.image_game_rooms.host_user_id = excluded.host_user_id;

  if not found then
    raise exception 'Room code is owned by another host.';
  end if;

  for v_player in select value from jsonb_array_elements(p_players)
  loop
    insert into public.image_game_players (
      id, room_code, display_name, team, reconnect_token_hash, connected, last_seen_at
    ) values (
      (v_player ->> 'id')::uuid,
      v_code,
      v_player ->> 'display_name',
      v_player ->> 'team',
      v_player ->> 'reconnect_token_hash',
      coalesce((v_player ->> 'connected')::boolean, false),
      now()
    )
    on conflict (id) do update set
      display_name = excluded.display_name,
      team = excluded.team,
      reconnect_token_hash = excluded.reconnect_token_hash,
      connected = excluded.connected,
      last_seen_at = now()
    where public.image_game_players.room_code = excluded.room_code;
  end loop;

  delete from public.image_game_players
  where room_code = v_code
    and not (id::text = any(array(
      select value ->> 'id' from jsonb_array_elements(p_players)
    )));

  if p_match is not null and jsonb_typeof(p_match) = 'object' then
    v_match_id := (p_match ->> 'id')::uuid;
    insert into public.image_game_matches (
      id, room_code, status, selected_category_ids, starting_team, active_team,
      timers_ms, correct_answers, winner_team, image_count, state, started_at, finished_at
    ) values (
      v_match_id,
      v_code,
      p_match ->> 'status',
      array(select jsonb_array_elements_text(coalesce(p_match -> 'selected_category_ids', '[]'::jsonb))),
      p_match ->> 'starting_team',
      p_match ->> 'active_team',
      coalesce(p_match -> 'timers_ms', '{"A":45000,"B":45000}'::jsonb),
      coalesce(p_match -> 'correct_answers', '{"A":0,"B":0}'::jsonb),
      p_match ->> 'winner_team',
      coalesce((p_match ->> 'image_count')::integer, 0),
      coalesce(p_match -> 'state', '{}'::jsonb),
      nullif(p_match ->> 'started_at', '')::timestamptz,
      nullif(p_match ->> 'finished_at', '')::timestamptz
    )
    on conflict (id) do update set
      status = excluded.status,
      active_team = excluded.active_team,
      timers_ms = excluded.timers_ms,
      correct_answers = excluded.correct_answers,
      winner_team = excluded.winner_team,
      image_count = excluded.image_count,
      state = excluded.state,
      started_at = excluded.started_at,
      finished_at = excluded.finished_at;

    for v_history in select value from jsonb_array_elements(p_history)
    loop
      insert into public.image_game_match_images (
        match_id, image_id, sequence, action, displayed_at, answer_snapshot
      ) values (
        v_match_id,
        (v_history ->> 'image_id')::uuid,
        (v_history ->> 'sequence')::integer,
        v_history ->> 'action',
        coalesce(nullif(v_history ->> 'displayed_at', '')::timestamptz, now()),
        coalesce(v_history -> 'answer_snapshot', '{}'::jsonb)
      )
      on conflict (match_id, sequence) do update set
        image_id = excluded.image_id,
        action = excluded.action,
        displayed_at = excluded.displayed_at,
        answer_snapshot = excluded.answer_snapshot;
    end loop;
  end if;
end;
$$;

revoke all on function public.image_game_save_snapshot(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.image_game_save_snapshot(jsonb, jsonb, jsonb, jsonb) to service_role;

create or replace function public.image_game_pick_image(p_categories text[], p_used_ids uuid[])
returns setof public.image_game_images
language sql
security definer
set search_path = ''
as $$
  select image.*
  from public.image_game_images as image
  where image.approval_status = 'approved'
    and image.category_id = any(p_categories)
    and not (image.id = any(coalesce(p_used_ids, '{}'::uuid[])))
  order by random()
  limit 1;
$$;

revoke all on function public.image_game_pick_image(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.image_game_pick_image(text[], uuid[]) to service_role;

create or replace function public.image_game_list_categories()
returns table (
  id text,
  name_ar text,
  description_ar text,
  active boolean,
  allocation_target integer,
  sort_order integer,
  approved_count bigint
)
language sql
security definer
set search_path = ''
as $$
  select category.id, category.name_ar, category.description_ar, category.active,
         category.allocation_target, category.sort_order,
         count(image.id) filter (where image.approval_status = 'approved')
  from public.image_game_categories as category
  left join public.image_game_images as image on image.category_id = category.id
  group by category.id
  order by category.sort_order, category.name_ar;
$$;

revoke all on function public.image_game_list_categories() from public, anon, authenticated;
grant execute on function public.image_game_list_categories() to service_role;

commit;
