-- =====================================================================
-- ZooClick – Fundación Zoológica de Cali
-- Migración 0001: esquema base
-- ---------------------------------------------------------------------
-- Principios:
--   * Toda la información privada (nombres de menores, familias, votos)
--     vive en tablas sin acceso para el rol anónimo.
--   * El público solo lee `event_public_state`, que no contiene datos
--     personales ni puntuaciones.
--   * Las transiciones de estado y los votos se ejecutan únicamente a
--     través de funciones SECURITY DEFINER (ver 0003_engine).
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Esquema interno: NO expuesto por la API REST de Supabase.
create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------
-- Administradores (vinculados a Supabase Auth)
-- ---------------------------------------------------------------------
create table public.admin_users (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  role         text not null default 'operator' check (role in ('admin', 'operator')),
  display_name text not null default '' check (char_length(display_name) <= 80),
  created_at   timestamptz not null default now()
);
comment on table public.admin_users is
  'admin: acceso total (incluye nombres de participantes y reportes). operator: controla el concurso sin ver datos personales.';

-- ---------------------------------------------------------------------
-- Eventos
-- ---------------------------------------------------------------------
create table public.events (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  name                text not null check (char_length(name) between 3 and 120),
  description         text not null default '' check (char_length(description) <= 1000),
  event_date          date,
  logo_path           text check (logo_path is null or char_length(logo_path) <= 300),
  is_demo             boolean not null default false,
  archived_at         timestamptz,
  status              text not null default 'DRAFT' check (status in (
                        'DRAFT', 'LOBBY', 'COUNTDOWN', 'VOTING', 'PAUSED', 'ROUND_CLOSED',
                        'TRANSITION', 'TIEBREAK', 'CALCULATING', 'RESULTS_READY', 'AWARDS', 'FINISHED')),
  paused_from         text check (paused_from is null or paused_from in (
                        'COUNTDOWN', 'VOTING', 'ROUND_CLOSED', 'TRANSITION')),
  current_round_id    uuid,
  phase_started_at    timestamptz,
  phase_ends_at       timestamptz,
  paused_remaining_ms integer check (paused_remaining_ms is null or paused_remaining_ms >= 0),
  photos_locked_at    timestamptz,
  shuffle_seed        text,
  awards_step         smallint not null default 0 check (awards_step between 0 and 4),
  awards_replay       integer not null default 0,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint paused_consistency check ((status = 'PAUSED') = (paused_from is not null))
);
create index events_status_idx on public.events (status) where archived_at is null;

create table public.event_settings (
  event_id                 uuid primary key references public.events (id) on delete cascade,
  vote_seconds             smallint not null default 15 check (vote_seconds between 5 and 120),
  transition_seconds       smallint not null default 3 check (transition_seconds between 1 and 30),
  countdown_seconds        smallint not null default 5 check (countdown_seconds between 3 and 30),
  min_participation_pct    smallint not null default 90 check (min_participation_pct between 0 and 100),
  max_extensions_per_round smallint not null default 1 check (max_extensions_per_round between 0 and 5),
  extension_seconds        smallint not null default 10 check (extension_seconds between 5 and 60),
  allow_early_close        boolean not null default true,
  auto_advance             boolean not null default true,
  repeat_pending_at_end    boolean not null default true,
  tiebreak_draw_enabled    boolean not null default true,
  sounds_enabled           boolean not null default true,
  music_enabled            boolean not null default false,
  animations_level         text not null default 'full' check (animations_level in ('full', 'reduced')),
  data_retention_days      smallint not null default 30 check (data_retention_days between 1 and 365),
  updated_at               timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Familias (identidad de votación) y participantes (niños)
-- ---------------------------------------------------------------------
create table public.families (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events (id) on delete cascade,
  label       text not null check (char_length(label) between 1 and 80),
  -- Seudónimo aleatorio usado en auditoría (no revela identidad).
  pseudonym   text not null default ('V-' || upper(substr(md5(gen_random_uuid()::text), 1, 8))),
  eligible    boolean not null default false,
  confirmed_at timestamptz,
  is_simulated boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (event_id, label),
  unique (event_id, pseudonym),
  unique (id, event_id)
);
create index families_event_idx on public.families (event_id);

create table public.participants (
  id                     uuid primary key default gen_random_uuid(),
  event_id               uuid not null references public.events (id) on delete cascade,
  family_id              uuid,
  full_name              text not null check (char_length(full_name) between 1 and 120),
  internal_code          text not null check (internal_code ~ '^[A-Za-z0-9_-]{1,32}$'),
  reveal_name_authorized boolean not null default false,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (event_id, internal_code),
  unique (id, event_id),
  foreign key (family_id, event_id) references public.families (id, event_id) on delete set null (family_id)
);
create index participants_event_idx on public.participants (event_id);
create index participants_family_idx on public.participants (family_id);

-- Credenciales de un solo uso (solo se guarda el hash SHA-256).
create table public.voter_credentials (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  family_id  uuid not null,
  code_hash  text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  status     text not null default 'active' check (status in ('active', 'used', 'revoked')),
  purpose    text not null default 'initial' check (purpose in ('initial', 'transfer')),
  created_at timestamptz not null default now(),
  used_at    timestamptz,
  revoked_at timestamptz,
  foreign key (family_id, event_id) references public.families (id, event_id) on delete cascade
);
create index voter_credentials_family_idx on public.voter_credentials (family_id);
create unique index voter_credentials_one_active on public.voter_credentials (family_id) where status = 'active';

create table public.voter_sessions (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events (id) on delete cascade,
  family_id     uuid not null,
  credential_id uuid references public.voter_credentials (id) on delete set null,
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  device_label  text not null default '' check (char_length(device_label) <= 120),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  rl_window_start timestamptz not null default now(),
  rl_count      integer not null default 0,
  foreign key (family_id, event_id) references public.families (id, event_id) on delete cascade
);
create index voter_sessions_family_idx on public.voter_sessions (family_id);
create index voter_sessions_seen_idx on public.voter_sessions (event_id, last_seen_at) where revoked_at is null;

-- ---------------------------------------------------------------------
-- Fotografías
-- ---------------------------------------------------------------------
create table public.photos (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references public.events (id) on delete cascade,
  participant_id uuid,
  public_number  smallint check (public_number is null or public_number between 1 and 999),
  public_code    text check (public_code is null or public_code ~ '^FOTO-[0-9]{3}$'),
  mobile_path    text not null check (char_length(mobile_path) <= 300),
  hd_path        text not null check (char_length(hd_path) <= 300),
  thumb_path     text not null check (char_length(thumb_path) <= 300),
  sha256         text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  original_mime  text not null check (original_mime in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')),
  width          integer not null check (width between 1 and 20000),
  height         integer not null check (height between 1 and 20000),
  bytes_mobile   integer not null check (bytes_mobile > 0),
  bytes_hd       integer not null check (bytes_hd > 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (event_id, sha256),
  unique (event_id, public_code),
  unique (event_id, public_number),
  unique (id, event_id),
  -- Una sola fotografía oficial por niño.
  unique (participant_id),
  foreign key (participant_id, event_id) references public.participants (id, event_id) on delete set null (participant_id)
);
create index photos_event_idx on public.photos (event_id);

-- ---------------------------------------------------------------------
-- Rondas de presentación (principales y de desempate)
-- ---------------------------------------------------------------------
create table public.tiebreak_rounds (
  id                  uuid primary key default gen_random_uuid(),
  event_id            uuid not null references public.events (id) on delete cascade,
  photo_ids           uuid[] not null check (cardinality(photo_ids) >= 2),
  positions_affected  smallint[] not null,
  eligible_family_ids uuid[] not null default '{}',
  excluded_family_ids uuid[] not null default '{}',
  status              text not null default 'pending' check (status in ('pending', 'running', 'done')),
  draw_results        jsonb not null default '[]'::jsonb,
  created_at          timestamptz not null default now(),
  started_at          timestamptz,
  finished_at         timestamptz,
  unique (id, event_id)
);
create index tiebreak_rounds_event_idx on public.tiebreak_rounds (event_id);

create table public.rounds (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events (id) on delete cascade,
  kind              text not null default 'main' check (kind in ('main', 'tiebreak')),
  tiebreak_round_id uuid references public.tiebreak_rounds (id) on delete cascade,
  photo_id          uuid not null,
  seq               smallint not null check (seq >= 1),
  status            text not null default 'scheduled' check (status in ('scheduled', 'voting', 'paused', 'closed', 'pending')),
  eligible_count    integer check (eligible_count is null or eligible_count >= 0),
  votes_count       integer check (votes_count is null or votes_count >= 0),
  extensions_used   smallint not null default 0,
  repeat_count      smallint not null default 0,
  opened_at         timestamptz,
  closes_at         timestamptz,
  closed_at         timestamptz,
  created_at        timestamptz not null default now(),
  unique (id, event_id),
  foreign key (photo_id, event_id) references public.photos (id, event_id),
  constraint tiebreak_link check ((kind = 'tiebreak') = (tiebreak_round_id is not null))
);
create unique index rounds_main_seq on public.rounds (event_id, seq) where kind = 'main';
create unique index rounds_main_photo on public.rounds (event_id, photo_id) where kind = 'main';
create unique index rounds_tb_seq on public.rounds (tiebreak_round_id, seq) where kind = 'tiebreak';
create unique index rounds_tb_photo on public.rounds (tiebreak_round_id, photo_id) where kind = 'tiebreak';
create index rounds_event_idx on public.rounds (event_id, kind, status);

alter table public.events
  add constraint events_current_round_fk foreign key (current_round_id) references public.rounds (id) on delete set null;

-- ---------------------------------------------------------------------
-- Votos (uno válido por familia y ronda; se cuenta la última selección)
-- ---------------------------------------------------------------------
create table public.votes (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id) on delete cascade,
  round_id        uuid not null,
  photo_id        uuid not null,
  family_id       uuid not null,
  score           smallint not null check (score between 1 and 5),
  revision        integer not null default 1 check (revision >= 1),
  idempotency_key uuid not null,
  created_at      timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default clock_timestamp(),
  unique (round_id, family_id),
  unique (event_id, photo_id, family_id),
  foreign key (round_id, event_id) references public.rounds (id, event_id) on delete cascade,
  foreign key (family_id, event_id) references public.families (id, event_id) on delete cascade
);
create index votes_round_idx on public.votes (round_id);
create index votes_photo_idx on public.votes (photo_id);

create table public.tiebreak_votes (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events (id) on delete cascade,
  tiebreak_round_id uuid not null,
  round_id          uuid not null,
  photo_id          uuid not null,
  family_id         uuid not null,
  score             smallint not null check (score between 1 and 5),
  revision          integer not null default 1 check (revision >= 1),
  idempotency_key   uuid not null,
  created_at        timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp(),
  unique (round_id, family_id),
  unique (tiebreak_round_id, photo_id, family_id),
  foreign key (round_id, event_id) references public.rounds (id, event_id) on delete cascade,
  foreign key (tiebreak_round_id, event_id) references public.tiebreak_rounds (id, event_id) on delete cascade,
  foreign key (family_id, event_id) references public.families (id, event_id) on delete cascade
);
create index tiebreak_votes_round_idx on public.tiebreak_votes (round_id);

-- Registro inmutable de cada inserción y modificación de voto.
create table public.vote_audit (
  id              bigint generated always as identity primary key,
  event_id        uuid not null references public.events (id) on delete cascade,
  round_id        uuid not null,
  photo_id        uuid not null,
  family_pseudonym text not null,
  is_tiebreak     boolean not null default false,
  action          text not null check (action in ('insert', 'update', 'idempotent_replay', 'rejected')),
  old_score       smallint,
  new_score       smallint,
  reason          text,
  idempotency_key uuid,
  server_ts       timestamptz not null default clock_timestamp()
);
create index vote_audit_event_idx on public.vote_audit (event_id, server_ts);

-- ---------------------------------------------------------------------
-- Resultados definitivos (versionados e inmutables una vez cerrados)
-- ---------------------------------------------------------------------
create table public.final_results (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events (id) on delete cascade,
  version     integer not null check (version >= 1),
  is_final    boolean not null default false,
  rankings    jsonb not null,
  top3        jsonb not null,
  sha256      text not null,
  computed_at timestamptz not null default now(),
  locked_at   timestamptz,
  unique (event_id, version)
);
create unique index final_results_one_final on public.final_results (event_id) where is_final;

-- ---------------------------------------------------------------------
-- Auditoría administrativa y de seguridad
-- ---------------------------------------------------------------------
create table public.audit_logs (
  id         bigint generated always as identity primary key,
  event_id   uuid references public.events (id) on delete cascade,
  actor_type text not null check (actor_type in ('admin', 'voter', 'system', 'public')),
  actor_id   uuid,
  action     text not null check (char_length(action) <= 80),
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index audit_logs_event_idx on public.audit_logs (event_id, created_at);

-- Limitación de solicitudes (intentos de activación, etc.).
create table private.rate_limits (
  key          text primary key,
  window_start timestamptz not null default now(),
  count        integer not null default 0
);

-- ---------------------------------------------------------------------
-- Estado público (lo único que leen el proyector y los celulares)
-- ---------------------------------------------------------------------
create table public.event_public_state (
  event_id            uuid primary key references public.events (id) on delete cascade,
  event_code          text not null unique,
  name                text not null,
  description         text not null default '',
  logo_path           text,
  is_demo             boolean not null default false,
  status              text not null,
  paused_from         text,
  round_id            uuid,
  round_kind          text,
  round_number        integer,
  total_rounds        integer not null default 0,
  photo_public_code   text,
  photo_mobile_path   text,
  photo_hd_path       text,
  next_photo_mobile_path text,
  next_photo_hd_path  text,
  phase_started_at    timestamptz,
  phase_ends_at       timestamptz,
  paused_remaining_ms integer,
  awards_step         smallint not null default 0,
  awards_replay       integer not null default 0,
  awards              jsonb not null default '[]'::jsonb,
  extra               jsonb not null default '{}'::jsonb,
  settings            jsonb not null default '{}'::jsonb,
  version             bigint not null default 1,
  updated_at          timestamptz not null default clock_timestamp()
);
