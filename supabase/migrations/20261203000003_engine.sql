-- =====================================================================
-- Migración 0003: motor del concurso
-- ---------------------------------------------------------------------
--  * Reloj oficial: clock_timestamp() del servidor PostgreSQL.
--  * Todas las transiciones bloquean la fila del evento (FOR UPDATE).
--  * Los votos bloquean la fila de la ronda (FOR SHARE); el cierre de la
--    ronda espera a que terminen los votos en curso y los posteriores son
--    rechazados: no hay condiciones de carrera.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Estado público
-- ---------------------------------------------------------------------
create or replace function private.round_scope_tiebreak(p_event uuid)
returns uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select id from public.tiebreak_rounds
  where event_id = p_event and status = 'running'
  order by created_at limit 1;
$$;

create or replace function private.next_scheduled_round(p_event uuid)
returns uuid
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_tb uuid := private.round_scope_tiebreak(p_event);
  v_id uuid;
begin
  if v_tb is null then
    select id into v_id from public.rounds
    where event_id = p_event and kind = 'main' and status = 'scheduled'
    order by seq limit 1;
  else
    select id into v_id from public.rounds
    where tiebreak_round_id = v_tb and status = 'scheduled'
    order by seq limit 1;
  end if;
  return v_id;
end;
$$;

create or replace function private.min_required(p_eligible integer, p_pct integer)
returns integer
language sql immutable
as $$
  -- Entero superior exacto: ceil(eligible * pct / 100) sin punto flotante.
  select (coalesce(p_eligible, 0) * p_pct + 99) / 100;
$$;

create or replace function private.refresh_public_state(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  p public.photos%rowtype;
  v_total integer := 0;
  v_next_mobile text;
  v_next_hd text;
  v_next uuid;
  v_awards jsonb := '[]'::jsonb;
  v_extra jsonb := '{}'::jsonb;
  v_tb uuid;
begin
  select * into e from public.events where id = p_event;
  if not found then
    return;
  end if;
  select * into s from public.event_settings where event_id = p_event;

  if e.current_round_id is not null then
    select * into r from public.rounds where id = e.current_round_id;
    select * into p from public.photos where id = r.photo_id;
  end if;

  v_tb := private.round_scope_tiebreak(p_event);
  if r.id is not null and r.kind = 'tiebreak' then
    select count(*) into v_total from public.rounds where tiebreak_round_id = r.tiebreak_round_id;
  elsif v_tb is not null then
    select count(*) into v_total from public.rounds where tiebreak_round_id = v_tb;
  else
    select count(*) into v_total from public.rounds where event_id = p_event and kind = 'main';
  end if;

  -- Precarga segura: solo la siguiente fotografía y solo durante transición/cuenta regresiva.
  if e.status in ('TRANSITION', 'COUNTDOWN') then
    v_next := private.next_scheduled_round(p_event);
    if v_next is not null then
      select ph.mobile_path, ph.hd_path into v_next_mobile, v_next_hd
      from public.rounds rr join public.photos ph on ph.id = rr.photo_id where rr.id = v_next;
    end if;
  end if;

  if e.status in ('AWARDS', 'FINISHED') then
    select coalesce(jsonb_agg(w.item order by (w.item ->> 'place')::int desc), '[]'::jsonb) into v_awards
    from (
      select jsonb_build_object(
        'place', (t ->> 'place')::int,
        'public_code', t ->> 'public_code',
        'photo_mobile_path', ph.mobile_path,
        'photo_hd_path', ph.hd_path,
        'average_display', t ->> 'average_display',
        'valid_votes', (t ->> 'valid_votes')::int,
        'eligible_voters', (t ->> 'eligible_voters')::int,
        'name', case when pa.reveal_name_authorized then pa.full_name else null end
      ) as item
      from public.final_results fr
      cross join lateral jsonb_array_elements(fr.top3) t
      join public.photos ph on ph.id = (t ->> 'photo_id')::uuid
      left join public.participants pa on pa.id = ph.participant_id
      where fr.event_id = p_event and fr.is_final
        and (
          ((t ->> 'place')::int = 3 and e.awards_step >= 1) or
          ((t ->> 'place')::int = 2 and e.awards_step >= 2) or
          ((t ->> 'place')::int = 1 and e.awards_step >= 3))
    ) w;
  end if;

  if e.status in ('TIEBREAK', 'CALCULATING', 'RESULTS_READY') or v_tb is not null then
    v_extra := jsonb_build_object(
      'tiebreak_pending', (select count(*) from public.tiebreak_rounds where event_id = p_event and status = 'pending'),
      'tiebreak_running', v_tb is not null,
      'tiebreak_photos', coalesce((select cardinality(photo_ids) from public.tiebreak_rounds
                                   where event_id = p_event and status in ('pending', 'running')
                                   order by created_at limit 1), 0),
      'draws', coalesce((
        select jsonb_agg(jsonb_build_object(
          'candidates', (select jsonb_agg(ph.public_code order by ph.public_code)
                         from jsonb_array_elements_text(d -> 'photos') x join public.photos ph on ph.id = x::uuid),
          'order', (select jsonb_agg(ph.public_code order by o.ord)
                    from jsonb_array_elements_text(d -> 'order') with ordinality o(x, ord)
                    join public.photos ph on ph.id = o.x::uuid),
          'performed_at', d ->> 'performed_at'))
        from public.tiebreak_rounds tb cross join lateral jsonb_array_elements(tb.draw_results) d
        where tb.event_id = p_event and e.status = 'RESULTS_READY'), '[]'::jsonb));
  end if;

  insert into public.event_public_state as ps (
    event_id, event_code, name, description, logo_path, is_demo, status, paused_from,
    round_id, round_kind, round_number, total_rounds, photo_public_code, photo_mobile_path, photo_hd_path,
    next_photo_mobile_path, next_photo_hd_path, phase_started_at, phase_ends_at, paused_remaining_ms,
    awards_step, awards_replay, awards, extra, settings, version, updated_at)
  values (
    e.id, e.code, e.name, e.description, e.logo_path, e.is_demo, e.status, e.paused_from,
    r.id, r.kind, r.seq, v_total, p.public_code,
    case when r.id is not null then p.mobile_path end,
    case when r.id is not null then p.hd_path end,
    v_next_mobile, v_next_hd, e.phase_started_at, e.phase_ends_at, e.paused_remaining_ms,
    e.awards_step, e.awards_replay, v_awards, v_extra,
    jsonb_build_object(
      'vote_seconds', s.vote_seconds,
      'transition_seconds', s.transition_seconds,
      'countdown_seconds', s.countdown_seconds,
      'sounds_enabled', s.sounds_enabled,
      'music_enabled', s.music_enabled,
      'animations_level', s.animations_level,
      'min_participation_pct', s.min_participation_pct,
      'tiebreak_draw_enabled', s.tiebreak_draw_enabled),
    1, clock_timestamp())
  on conflict (event_id) do update set
    event_code = excluded.event_code, name = excluded.name, description = excluded.description,
    logo_path = excluded.logo_path, is_demo = excluded.is_demo, status = excluded.status,
    paused_from = excluded.paused_from, round_id = excluded.round_id, round_kind = excluded.round_kind,
    round_number = excluded.round_number, total_rounds = excluded.total_rounds,
    photo_public_code = excluded.photo_public_code, photo_mobile_path = excluded.photo_mobile_path,
    photo_hd_path = excluded.photo_hd_path, next_photo_mobile_path = excluded.next_photo_mobile_path,
    next_photo_hd_path = excluded.next_photo_hd_path, phase_started_at = excluded.phase_started_at,
    phase_ends_at = excluded.phase_ends_at, paused_remaining_ms = excluded.paused_remaining_ms,
    awards_step = excluded.awards_step, awards_replay = excluded.awards_replay, awards = excluded.awards,
    extra = excluded.extra, settings = excluded.settings, version = ps.version + 1, updated_at = clock_timestamp();
end;
$$;

create or replace function private.on_event_change()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform private.refresh_public_state(new.id);
  return null;
end;
$$;
create trigger events_public_state after insert or update on public.events
  for each row execute function private.on_event_change();

create or replace function private.on_settings_change()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform private.refresh_public_state(new.event_id);
  return null;
end;
$$;
create trigger settings_public_state after insert or update on public.event_settings
  for each row execute function private.on_settings_change();

-- Al cambiar la autorización de nombre durante la premiación, refrescar.
create or replace function private.on_participant_consent()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.reveal_name_authorized is distinct from old.reveal_name_authorized then
    perform private.refresh_public_state(new.event_id);
  end if;
  return null;
end;
$$;
create trigger participants_consent after update on public.participants
  for each row execute function private.on_participant_consent();

-- ---------------------------------------------------------------------
-- Funciones públicas de lectura
-- ---------------------------------------------------------------------
create or replace function public.server_time()
returns timestamptz
language sql volatile
as $$ select clock_timestamp(); $$;

create or replace function public.get_public_state(p_event_code text)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(ps) || jsonb_build_object('server_time', clock_timestamp())
  from public.event_public_state ps
  join public.events e on e.id = ps.event_id
  where ps.event_code = upper(trim(p_event_code)) and e.archived_at is null;
$$;

create or replace function private.round_counts(p_round uuid)
returns integer
language sql stable security definer
set search_path = public, pg_temp
as $$
  select case r.kind
    when 'main' then (select count(*)::int from public.votes v where v.round_id = r.id)
    else (select count(*)::int from public.tiebreak_votes v where v.round_id = r.id) end
  from public.rounds r where r.id = p_round;
$$;

create or replace function private.connected_families(p_event uuid)
returns integer
language sql stable security definer
set search_path = public, pg_temp
as $$
  select count(distinct family_id)::int from public.voter_sessions
  where event_id = p_event and revoked_at is null and last_seen_at > clock_timestamp() - interval '45 seconds';
$$;

-- Progreso agregado (sin puntuaciones). Usado por el proyector y el panel.
create or replace function public.get_round_progress(p_event_code text)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  v_votes integer := 0;
begin
  select * into e from public.events where code = upper(trim(p_event_code)) and archived_at is null;
  if not found then
    return null;
  end if;
  select * into s from public.event_settings where event_id = e.id;
  if e.current_round_id is not null then
    select * into r from public.rounds where id = e.current_round_id;
    v_votes := private.round_counts(r.id);
  end if;
  return jsonb_build_object(
    'round_id', r.id,
    'round_eligible', r.eligible_count,
    'votes', v_votes,
    'min_required', private.min_required(r.eligible_count, s.min_participation_pct),
    'connected', private.connected_families(e.id),
    'eligible_families', (select count(*) from public.families where event_id = e.id and eligible),
    'activated_families', (select count(distinct family_id) from public.voter_sessions
                           where event_id = e.id and revoked_at is null),
    'registered_families', (select count(*) from public.families where event_id = e.id),
    'server_time', clock_timestamp());
end;
$$;

-- ---------------------------------------------------------------------
-- Acceso de familias
-- ---------------------------------------------------------------------
create or replace function public.activate_voter(p_event_code text, p_access_code text, p_device_label text default '')
returns jsonb
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_ip text := private.client_ip();
  e public.events%rowtype;
  c public.voter_credentials%rowtype;
  f public.families%rowtype;
  v_code text;
  v_token text;
begin
  if private.rate_limit_exceeded('act-fail-ip:' || v_ip, 30, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  select * into e from public.events
  where code = upper(trim(coalesce(p_event_code, ''))) and archived_at is null;
  if not found then
    perform private.rate_limit_hit('act-fail-ip:' || v_ip, 1000000, interval '10 minutes');
    return jsonb_build_object('ok', false, 'error', 'EVENT_NOT_FOUND');
  end if;
  if e.status = 'FINISHED' then
    return jsonb_build_object('ok', false, 'error', 'EVENT_FINISHED');
  end if;
  if private.rate_limit_exceeded('act-fail-ev:' || e.id, 300, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  v_code := private.normalize_access_code(p_access_code);
  if v_code is not null then
    select * into c from public.voter_credentials
    where code_hash = private.sha256_hex(v_code) and event_id = e.id
    for update;
  end if;

  if v_code is null or c.id is null or c.status = 'revoked' then
    perform private.rate_limit_hit('act-fail-ip:' || v_ip, 1000000, interval '10 minutes');
    perform private.rate_limit_hit('act-fail-ev:' || e.id, 1000000, interval '10 minutes');
    perform private.log(e.id, 'public', null, 'voter_activation_failed', jsonb_build_object('ip_hash', left(private.sha256_hex(v_ip), 12)));
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE');
  end if;

  if c.status = 'used' then
    perform private.log(e.id, 'public', null, 'voter_activation_reused_code', jsonb_build_object('credential', c.id));
    return jsonb_build_object('ok', false, 'error', 'CODE_ALREADY_USED');
  end if;

  select * into f from public.families where id = c.family_id;

  update public.voter_credentials set status = 'used', used_at = clock_timestamp() where id = c.id;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.voter_sessions (event_id, family_id, credential_id, token_hash, device_label)
  values (e.id, f.id, c.id, private.sha256_hex(v_token), left(coalesce(p_device_label, ''), 120));

  perform private.log(e.id, 'voter', f.id, 'voter_activated', jsonb_build_object('pseudonym', f.pseudonym, 'purpose', c.purpose));

  return jsonb_build_object(
    'ok', true,
    'session_token', v_token,
    'family_label', f.label,
    'event_code', e.code);
end;
$$;

create or replace function private.session_from_token(p_token text)
returns public.voter_sessions
language sql stable security definer
set search_path = public, pg_temp
as $$
  select * from public.voter_sessions
  where token_hash = private.sha256_hex(coalesce(p_token, '')) and revoked_at is null;
$$;

-- Estado personal del votante para la ronda actual (también actúa como latido de conexión).
create or replace function public.get_voter_state(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  vs public.voter_sessions%rowtype;
  f public.families%rowtype;
  e public.events%rowtype;
  r public.rounds%rowtype;
  tb public.tiebreak_rounds%rowtype;
  v_owner uuid;
  v_score smallint;
  v_rev integer;
  v_block text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_SESSION');
  end if;
  vs := private.session_from_token(p_token);
  if vs.id is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_SESSION');
  end if;
  if vs.last_seen_at < clock_timestamp() - interval '5 seconds' then
    update public.voter_sessions set last_seen_at = clock_timestamp() where id = vs.id;
  end if;
  select * into f from public.families where id = vs.family_id;
  select * into e from public.events where id = vs.event_id;

  if e.photos_locked_at is not null and not f.eligible then
    v_block := 'not_eligible';
  end if;

  if e.current_round_id is not null then
    select * into r from public.rounds where id = e.current_round_id;
    if r.kind = 'main' then
      select pa.family_id into v_owner from public.photos ph
      left join public.participants pa on pa.id = ph.participant_id where ph.id = r.photo_id;
      if v_owner = f.id then
        v_block := 'own_photo';
      end if;
      select score, revision into v_score, v_rev from public.votes where round_id = r.id and family_id = f.id;
    else
      select * into tb from public.tiebreak_rounds where id = r.tiebreak_round_id;
      if v_block is null and not (f.id = any (tb.eligible_family_ids)) then
        v_block := 'tiebreak_excluded';
      end if;
      select score, revision into v_score, v_rev from public.tiebreak_votes where round_id = r.id and family_id = f.id;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'family_label', f.label,
    'event_code', e.code,
    'eligible', f.eligible,
    'round_id', r.id,
    'my_score', v_score,
    'revision', v_rev,
    'block_reason', v_block,
    'server_time', clock_timestamp());
end;
$$;

-- ---------------------------------------------------------------------
-- Votación
-- ---------------------------------------------------------------------
create or replace function public.cast_vote(p_token text, p_round_id uuid, p_score integer, p_idempotency_key uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  vs public.voter_sessions%rowtype;
  f public.families%rowtype;
  e public.events%rowtype;
  r public.rounds%rowtype;
  tb public.tiebreak_rounds%rowtype;
  v_owner uuid;
  v_old_score smallint;
  v_old_key uuid;
  v_rev integer;
  v_rl integer;
  v_now timestamptz;
  v_reason text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_SESSION');
  end if;
  vs := private.session_from_token(p_token);
  if vs.id is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_SESSION');
  end if;

  -- Limitación: 60 operaciones por 10 segundos por sesión.
  update public.voter_sessions set
    rl_count = case when rl_window_start < clock_timestamp() - interval '10 seconds' then 1 else rl_count + 1 end,
    rl_window_start = case when rl_window_start < clock_timestamp() - interval '10 seconds' then clock_timestamp() else rl_window_start end,
    last_seen_at = clock_timestamp()
  where id = vs.id
  returning rl_count into v_rl;
  if v_rl > 60 then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  if p_idempotency_key is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;

  select * into f from public.families where id = vs.family_id;

  -- Bloqueo compartido de la ronda: el cierre esperará a que este voto termine.
  select * into r from public.rounds where id = p_round_id and event_id = vs.event_id for share;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ROUND_NOT_FOUND');
  end if;
  select * into e from public.events where id = vs.event_id;

  if p_score is null or p_score < 1 or p_score > 5 then
    v_reason := 'INVALID_SCORE';
  elsif not f.eligible then
    v_reason := 'NOT_ELIGIBLE';
  elsif e.current_round_id is distinct from r.id then
    v_reason := 'ROUND_NOT_CURRENT';
  else
    v_now := clock_timestamp();
    if r.status <> 'voting' or r.closes_at is null or v_now >= r.closes_at then
      v_reason := 'ROUND_CLOSED';
    end if;
  end if;

  if v_reason is null then
    if r.kind = 'main' then
      select pa.family_id into v_owner from public.photos ph
      left join public.participants pa on pa.id = ph.participant_id where ph.id = r.photo_id;
      if v_owner = f.id then
        v_reason := 'OWN_PHOTO';
      end if;
    else
      select * into tb from public.tiebreak_rounds where id = r.tiebreak_round_id;
      if not (f.id = any (tb.eligible_family_ids)) then
        v_reason := 'TIEBREAK_EXCLUDED';
      end if;
    end if;
  end if;

  if v_reason is not null then
    insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, is_tiebreak, action, new_score, reason, idempotency_key)
    values (r.event_id, r.id, r.photo_id, f.pseudonym, r.kind = 'tiebreak', 'rejected',
            case when p_score between 1 and 5 then p_score end, v_reason, p_idempotency_key);
    return jsonb_build_object('ok', false, 'error', v_reason);
  end if;

  perform private.engine_on();

  if r.kind = 'main' then
    select score, idempotency_key, revision into v_old_score, v_old_key, v_rev
    from public.votes where round_id = r.id and family_id = f.id for update;
    if found and v_old_key = p_idempotency_key then
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, action, old_score, new_score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.pseudonym, 'idempotent_replay', v_old_score, v_old_score, p_idempotency_key);
      return jsonb_build_object('ok', true, 'score', v_old_score, 'revision', v_rev, 'round_id', r.id, 'replay', true);
    elsif found then
      update public.votes set score = p_score, revision = revision + 1, idempotency_key = p_idempotency_key,
        updated_at = clock_timestamp()
      where round_id = r.id and family_id = f.id returning revision into v_rev;
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, action, old_score, new_score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.pseudonym, 'update', v_old_score, p_score, p_idempotency_key);
    else
      insert into public.votes (event_id, round_id, photo_id, family_id, score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.id, p_score, p_idempotency_key)
      on conflict (round_id, family_id) do nothing
      returning revision into v_rev;
      if v_rev is null then
        -- Carrera entre dos solicitudes simultáneas de la misma familia: reintentar como actualización.
        return public.cast_vote(p_token, p_round_id, p_score, p_idempotency_key);
      end if;
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, action, new_score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.pseudonym, 'insert', p_score, p_idempotency_key);
    end if;
  else
    select score, idempotency_key, revision into v_old_score, v_old_key, v_rev
    from public.tiebreak_votes where round_id = r.id and family_id = f.id for update;
    if found and v_old_key = p_idempotency_key then
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, is_tiebreak, action, old_score, new_score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.pseudonym, true, 'idempotent_replay', v_old_score, v_old_score, p_idempotency_key);
      return jsonb_build_object('ok', true, 'score', v_old_score, 'revision', v_rev, 'round_id', r.id, 'replay', true);
    elsif found then
      update public.tiebreak_votes set score = p_score, revision = revision + 1, idempotency_key = p_idempotency_key,
        updated_at = clock_timestamp()
      where round_id = r.id and family_id = f.id returning revision into v_rev;
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, is_tiebreak, action, old_score, new_score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.pseudonym, true, 'update', v_old_score, p_score, p_idempotency_key);
    else
      insert into public.tiebreak_votes (event_id, tiebreak_round_id, round_id, photo_id, family_id, score, idempotency_key)
      values (r.event_id, r.tiebreak_round_id, r.id, r.photo_id, f.id, p_score, p_idempotency_key)
      on conflict (round_id, family_id) do nothing
      returning revision into v_rev;
      if v_rev is null then
        return public.cast_vote(p_token, p_round_id, p_score, p_idempotency_key);
      end if;
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, is_tiebreak, action, new_score, idempotency_key)
      values (r.event_id, r.id, r.photo_id, f.pseudonym, true, 'insert', p_score, p_idempotency_key);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'score', p_score, 'revision', v_rev, 'round_id', r.id, 'replay', false);
end;
$$;

-- ---------------------------------------------------------------------
-- Transiciones del motor
-- ---------------------------------------------------------------------
create or replace function private.open_round(p_event uuid, p_round uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  v_eligible integer;
  v_ends timestamptz;
begin
  perform private.engine_on();
  select * into s from public.event_settings where event_id = p_event;
  select * into r from public.rounds where id = p_round for no key update;

  if r.eligible_count is null then
    if r.kind = 'main' then
      select count(*) into v_eligible from public.families f
      where f.event_id = p_event and f.eligible
        and not exists (
          select 1 from public.photos ph join public.participants pa on pa.id = ph.participant_id
          where ph.id = r.photo_id and pa.family_id = f.id);
    else
      select cardinality(eligible_family_ids) into v_eligible from public.tiebreak_rounds where id = r.tiebreak_round_id;
    end if;
  else
    v_eligible := r.eligible_count;
  end if;

  v_ends := clock_timestamp() + make_interval(secs => s.vote_seconds);
  update public.rounds set status = 'voting', opened_at = coalesce(opened_at, clock_timestamp()),
    closes_at = v_ends, closed_at = null, eligible_count = v_eligible
  where id = p_round;

  update public.events set status = 'VOTING', current_round_id = p_round,
    phase_started_at = clock_timestamp(), phase_ends_at = v_ends, paused_remaining_ms = null, paused_from = null
  where id = p_event;

  perform private.log(p_event, 'system', null, 'round_opened',
    jsonb_build_object('round_id', p_round, 'seq', r.seq, 'kind', r.kind, 'repeat', r.repeat_count, 'eligible', v_eligible));
end;
$$;

-- Abre la siguiente ronda programada o pasa a CALCULATING.
create or replace function private.open_next_round(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  s public.event_settings%rowtype;
  v_tb uuid := private.round_scope_tiebreak(p_event);
  v_next uuid;
begin
  perform private.engine_on();
  select * into s from public.event_settings where event_id = p_event;
  v_next := private.next_scheduled_round(p_event);

  if v_next is null and s.repeat_pending_at_end then
    -- Regla predefinida: las rondas pendientes se repiten una vez al final de la secuencia.
    select id into v_next from public.rounds
    where event_id = p_event and status = 'pending' and repeat_count = 0
      and ((v_tb is null and kind = 'main') or tiebreak_round_id = v_tb)
    order by seq limit 1;
    if v_next is not null then
      update public.rounds set repeat_count = repeat_count + 1, extensions_used = 0 where id = v_next;
      perform private.log(p_event, 'system', null, 'round_repeat_scheduled', jsonb_build_object('round_id', v_next));
    end if;
  end if;

  if v_next is not null then
    perform private.open_round(p_event, v_next);
    return;
  end if;

  if v_tb is not null and not exists (
      select 1 from public.rounds where tiebreak_round_id = v_tb and status <> 'closed') then
    update public.tiebreak_rounds set status = 'done', finished_at = clock_timestamp() where id = v_tb;
    perform private.log(p_event, 'system', null, 'tiebreak_finished', jsonb_build_object('tiebreak_id', v_tb));
  end if;

  update public.events set status = 'CALCULATING', current_round_id = null,
    phase_started_at = clock_timestamp(), phase_ends_at = null, paused_remaining_ms = null
  where id = p_event;
  perform private.log(p_event, 'system', null, 'sequence_finished', '{}'::jsonb);
end;
$$;

create or replace function private.close_round(p_event uuid, p_reason text)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  v_votes integer;
  v_min integer;
begin
  perform private.engine_on();
  select * into e from public.events where id = p_event;
  select * into s from public.event_settings where event_id = p_event;
  -- FOR UPDATE espera a que finalicen los votos que tienen bloqueo compartido.
  select * into r from public.rounds where id = e.current_round_id for no key update;

  v_votes := private.round_counts(r.id);
  update public.rounds set status = 'closed', closed_at = clock_timestamp(),
    closes_at = least(coalesce(closes_at, clock_timestamp()), clock_timestamp()), votes_count = v_votes
  where id = r.id;

  v_min := private.min_required(r.eligible_count, s.min_participation_pct);
  perform private.log(p_event, 'system', null, 'round_closed',
    jsonb_build_object('round_id', r.id, 'seq', r.seq, 'kind', r.kind, 'votes', v_votes,
                       'eligible', r.eligible_count, 'min_required', v_min, 'reason', p_reason));

  if s.auto_advance and v_votes >= v_min then
    update public.events set status = 'TRANSITION', phase_started_at = clock_timestamp(),
      phase_ends_at = clock_timestamp() + make_interval(secs => s.transition_seconds)
    where id = p_event;
  else
    update public.events set status = 'ROUND_CLOSED', phase_started_at = clock_timestamp(), phase_ends_at = null
    where id = p_event;
  end if;
end;
$$;

-- Avanza las transiciones temporizadas vencidas. Idempotente y seguro de invocar por cualquiera.
create or replace function private.tick(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  i integer;
begin
  for i in 1..4 loop
    select * into e from public.events where id = p_event for no key update skip locked;
    if not found then
      return; -- otra transacción está procesando el evento
    end if;
    select * into s from public.event_settings where event_id = p_event;

    if e.status = 'COUNTDOWN' and clock_timestamp() >= e.phase_ends_at then
      perform private.open_next_round(p_event);
    elsif e.status = 'VOTING' and clock_timestamp() >= e.phase_ends_at then
      perform private.close_round(p_event, 'time_expired');
    elsif e.status = 'VOTING' and s.allow_early_close then
      select * into r from public.rounds where id = e.current_round_id;
      if r.eligible_count > 0 and private.round_counts(r.id) >= r.eligible_count then
        perform private.close_round(p_event, 'all_voted');
      else
        return;
      end if;
    elsif e.status = 'TRANSITION' and clock_timestamp() >= e.phase_ends_at then
      perform private.open_next_round(p_event);
    else
      return;
    end if;
  end loop;
end;
$$;

create or replace function public.tick_event(p_event_code text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_status text;
begin
  select id, status into v_id, v_status from public.events
  where code = upper(trim(p_event_code)) and archived_at is null;
  if v_id is null then
    return null;
  end if;
  if v_status in ('COUNTDOWN', 'VOTING', 'TRANSITION') then
    perform private.tick(v_id);
  end if;
  return public.get_public_state(p_event_code);
end;
$$;

-- ---------------------------------------------------------------------
-- Clasificación exacta y desempates
-- ---------------------------------------------------------------------
-- Las comparaciones usan claves enteras exactas: para cada promedio s/n
-- se calcula s*K/n con K = mcm de todos los denominadores n, de modo que
-- la división es exacta (aritmética entera de precisión arbitraria).
-- Esto equivale a la multiplicación cruzada s_a*n_b vs s_b*n_a.
create or replace function private.lcm_of(p_values integer[])
returns numeric
language plpgsql immutable
as $$
declare
  v_k numeric := 1;
  v integer;
begin
  foreach v in array coalesce(p_values, '{}') loop
    if v is not null and v > 0 then
      v_k := lcm(v_k, v::numeric);
    end if;
  end loop;
  return v_k;
end;
$$;

create or replace function private.sorted_uuid_array(p uuid[])
returns uuid[]
language sql immutable
as $$ select coalesce(array_agg(x order by x), '{}') from unnest(p) x; $$;

create or replace function private.compute_ranking(p_event uuid, p_allow_side_effects boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_settings public.event_settings%rowtype;
  v_k numeric;
  v_status text := 'ok';
  g record;
  v_tb public.tiebreak_rounds%rowtype;
  v_draw jsonb;
  v_order uuid[];
  v_eligible uuid[];
  v_excluded uuid[];
  v_rankings jsonb;
  v_created integer := 0;
begin
  select * into v_settings from public.event_settings where event_id = p_event;

  drop table if exists _zc_rank;
  create temp table _zc_rank (
    photo_id uuid primary key,
    public_code text,
    public_number integer,
    participant_id uuid,
    owner_family uuid,
    eligible integer,
    closed_at timestamptz,
    n integer, s integer, c1 integer, c2 integer, c3 integer, c4 integer, c5 integer,
    has_votes boolean,
    k1 numeric, k2 numeric, k3 numeric,
    g1 integer, g1_size integer,
    tb_id uuid, t_n integer, t_s integer, t_c4 integer, t_c5 integer,
    tk1 numeric, tk2 numeric, tk3 numeric,
    g2 integer, g2_size integer,
    draw_pos integer,
    final_pos integer, final_size integer,
    criterion text
  ) on commit drop;

  insert into _zc_rank (photo_id, public_code, public_number, participant_id, owner_family, eligible, closed_at,
                        n, s, c1, c2, c3, c4, c5)
  select ph.id, ph.public_code, ph.public_number, ph.participant_id, pa.family_id, r.eligible_count, r.closed_at,
         count(v.id)::int, coalesce(sum(v.score), 0)::int,
         count(*) filter (where v.score = 1)::int, count(*) filter (where v.score = 2)::int,
         count(*) filter (where v.score = 3)::int, count(*) filter (where v.score = 4)::int,
         count(*) filter (where v.score = 5)::int
  from public.photos ph
  join public.rounds r on r.photo_id = ph.id and r.kind = 'main'
  left join public.participants pa on pa.id = ph.participant_id
  left join public.votes v on v.round_id = r.id
  where ph.event_id = p_event
  group by ph.id, ph.public_code, ph.public_number, ph.participant_id, pa.family_id, r.eligible_count, r.closed_at;

  update _zc_rank set has_votes = n > 0;
  select private.lcm_of(array_agg(n)) into v_k from _zc_rank where n > 0;
  update _zc_rank set
    k1 = case when n > 0 then div(s::numeric * v_k, n) else -1 end,
    k2 = case when n > 0 then div(c5::numeric * v_k, n) else -1 end,
    k3 = case when n > 0 then div(c4::numeric * v_k, n) else -1 end;

  -- Criterios 1-3: promedio exacto, % de votos de 5, % de votos de 4.
  with ranked as (
    select photo_id,
      rank() over (order by has_votes desc, k1 desc, k2 desc, k3 desc) as g,
      count(*) over (partition by has_votes, k1, k2, k3) as sz
    from _zc_rank)
  update _zc_rank z set g1 = ranked.g, g1_size = ranked.sz from ranked where ranked.photo_id = z.photo_id;

  -- Criterio 4: ronda especial de desempate para grupos empatados que afectan el podio.
  for g in
    select g1, private.sorted_uuid_array(array_agg(photo_id)) as photos, min(g1_size) as sz
    from _zc_rank where has_votes and g1 <= 3 and g1_size > 1
    group by g1 order by g1
  loop
    select * into v_tb from public.tiebreak_rounds
    where event_id = p_event and private.sorted_uuid_array(photo_ids) = g.photos
    order by created_at desc limit 1;

    if v_tb.id is null then
      v_status := 'tiebreak_required';
      if p_allow_side_effects then
        select coalesce(array_agg(f.id), '{}') into v_excluded from public.families f
        where f.event_id = p_event and f.eligible and exists (
          select 1 from public.photos ph join public.participants pa on pa.id = ph.participant_id
          where ph.id = any (g.photos) and pa.family_id = f.id);
        select coalesce(array_agg(f.id), '{}') into v_eligible from public.families f
        where f.event_id = p_event and f.eligible and not (f.id = any (v_excluded));
        perform private.engine_on();
        insert into public.tiebreak_rounds (event_id, photo_ids, positions_affected, eligible_family_ids, excluded_family_ids)
        values (p_event, g.photos,
                (select array_agg(x::smallint) from generate_series(g.g1, least(3, g.g1 + g.sz - 1)) x),
                v_eligible, v_excluded);
        v_created := v_created + 1;
        perform private.log(p_event, 'system', null, 'tiebreak_created',
          jsonb_build_object('photos', g.photos, 'positions', g.g1 || '-' || least(3, g.g1 + g.sz - 1)));
      end if;
    elsif v_tb.status <> 'done' then
      v_status := 'tiebreak_required';
    else
      update _zc_rank set tb_id = v_tb.id where photo_id = any (g.photos);
    end if;
    v_tb := null;
  end loop;

  if v_status <> 'ok' then
    return jsonb_build_object('status', v_status, 'tiebreaks_created', v_created);
  end if;

  -- Estadísticas de las rondas de desempate (almacenadas por separado).
  update _zc_rank z set t_n = t.n, t_s = t.s, t_c4 = t.c4, t_c5 = t.c5
  from (
    select z2.photo_id, count(tv.id)::int n, coalesce(sum(tv.score), 0)::int s,
           count(*) filter (where tv.score = 4)::int c4, count(*) filter (where tv.score = 5)::int c5
    from _zc_rank z2
    left join public.tiebreak_votes tv on tv.tiebreak_round_id = z2.tb_id and tv.photo_id = z2.photo_id
    where z2.tb_id is not null
    group by z2.photo_id) t
  where t.photo_id = z.photo_id;

  for g in select distinct tb_id from _zc_rank where tb_id is not null loop
    select private.lcm_of(array_agg(t_n)) into v_k from _zc_rank where tb_id = g.tb_id and t_n > 0;
    update _zc_rank set
      tk1 = case when t_n > 0 then div(t_s::numeric * v_k, t_n) else -1 end,
      tk2 = case when t_n > 0 then div(t_c5::numeric * v_k, t_n) else -1 end,
      tk3 = case when t_n > 0 then div(t_c4::numeric * v_k, t_n) else -1 end
    where tb_id = g.tb_id;
  end loop;
  update _zc_rank set tk1 = 0, tk2 = 0, tk3 = 0 where tb_id is null;

  with ranked as (
    select photo_id,
      rank() over (order by has_votes desc, k1 desc, k2 desc, k3 desc, tk1 desc, tk2 desc, tk3 desc) as g,
      count(*) over (partition by has_votes, k1, k2, k3, tk1, tk2, tk3) as sz
    from _zc_rank)
  update _zc_rank z set g2 = ranked.g, g2_size = ranked.sz from ranked where ranked.photo_id = z.photo_id;

  -- Criterio 5: sorteo auditable (una sola vez; el resultado queda registrado y no se repite).
  for g in
    select g2, private.sorted_uuid_array(array_agg(photo_id)) as photos, min(tb_id::text)::uuid as tb_id
    from _zc_rank where has_votes and g2 <= 3 and g2_size > 1
    group by g2 order by g2
  loop
    select d into v_draw from public.tiebreak_rounds tb, jsonb_array_elements(tb.draw_results) d
    where tb.id = g.tb_id
      and private.sorted_uuid_array(array(select jsonb_array_elements_text(d -> 'photos')::uuid)) = g.photos
    limit 1;

    if v_draw is null then
      if not v_settings.tiebreak_draw_enabled then
        return jsonb_build_object('status', 'unresolved_tie');
      end if;
      if not p_allow_side_effects then
        return jsonb_build_object('status', 'draw_required');
      end if;
      select array_agg(x order by extensions.gen_random_bytes(16)) into v_order from unnest(g.photos) x;
      v_draw := jsonb_build_object(
        'photos', to_jsonb(g.photos),
        'order', to_jsonb(v_order),
        'performed_at', clock_timestamp(),
        'nonce', encode(extensions.gen_random_bytes(16), 'hex'));
      perform private.engine_on();
      update public.tiebreak_rounds set draw_results = draw_results || jsonb_build_array(v_draw) where id = g.tb_id;
      perform private.log(p_event, 'system', null, 'tiebreak_draw_performed', v_draw);
    end if;

    update _zc_rank z set draw_pos = o.ord
    from jsonb_array_elements_text(v_draw -> 'order') with ordinality o(x, ord)
    where z.photo_id = o.x::uuid;
    v_draw := null;
  end loop;

  with ranked as (
    select photo_id,
      rank() over (order by has_votes desc, k1 desc, k2 desc, k3 desc, tk1 desc, tk2 desc, tk3 desc, draw_pos asc nulls last) as g,
      count(*) over (partition by has_votes, k1, k2, k3, tk1, tk2, tk3, draw_pos) as sz
    from _zc_rank)
  update _zc_rank z set final_pos = ranked.g, final_size = ranked.sz from ranked where ranked.photo_id = z.photo_id;

  -- Criterio aplicado: el más profundo necesario para separar la foto de sus vecinas.
  with ordered as (
    select z.*,
      lag(photo_id) over w as prev_id, lead(photo_id) over w as next_id
    from _zc_rank z
    window w as (order by final_pos, public_number)),
  levels as (
    select o.photo_id,
      (select case
         when p.photo_id is null then null
         when o.has_votes <> p.has_votes then 1
         when o.k1 <> p.k1 then 1 when o.k2 <> p.k2 then 2 when o.k3 <> p.k3 then 3
         when o.tk1 <> p.tk1 or o.tk2 <> p.tk2 or o.tk3 <> p.tk3 then 4
         when o.draw_pos is distinct from p.draw_pos then 5 else 0 end
       from _zc_rank p where p.photo_id = o.prev_id) as lp,
      (select case
         when nx.photo_id is null then null
         when o.has_votes <> nx.has_votes then 1
         when o.k1 <> nx.k1 then 1 when o.k2 <> nx.k2 then 2 when o.k3 <> nx.k3 then 3
         when o.tk1 <> nx.tk1 or o.tk2 <> nx.tk2 or o.tk3 <> nx.tk3 then 4
         when o.draw_pos is distinct from nx.draw_pos then 5 else 0 end
       from _zc_rank nx where nx.photo_id = o.next_id) as ln
    from ordered o)
  update _zc_rank z set criterion = case
      when not z.has_votes then 'sin_votos'
      when l.lp = 0 or l.ln = 0 then 'empate'
      else case greatest(coalesce(l.lp, 1), coalesce(l.ln, 1))
        when 1 then 'promedio' when 2 then 'porcentaje_5' when 3 then 'porcentaje_4'
        when 4 then 'ronda_desempate' when 5 then 'sorteo' end
    end
  from levels l where l.photo_id = z.photo_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'position', final_pos,
      'photo_id', photo_id,
      'public_code', public_code,
      'participant_id', participant_id,
      'valid_votes', n,
      'eligible_voters', eligible,
      'total_points', s,
      'average_exact', case when n > 0 then s || '/' || n end,
      'average_decimal', case when n > 0 then round(s::numeric / n, 10)::text end,
      'average_display', case when n > 0 then to_char(round(s::numeric / n, 2), 'FM0.00') end,
      'counts', jsonb_build_array(c1, c2, c3, c4, c5),
      'tiebreak', case when tb_id is not null then jsonb_build_object('tiebreak_id', tb_id, 'votes', t_n, 'points', t_s, 'fives', t_c5, 'fours', t_c4) end,
      'draw_position', draw_pos,
      'criterion', criterion,
      'closed_at', closed_at
    ) order by final_pos, public_number), '[]'::jsonb)
  into v_rankings from _zc_rank;

  return jsonb_build_object('status', 'ok', 'rankings', v_rankings);
end;
$$;

-- ---------------------------------------------------------------------
-- Funciones administrativas: eventos
-- ---------------------------------------------------------------------
create or replace function public.admin_create_event(
  p_name text, p_description text default '', p_event_date date default null, p_is_demo boolean default false)
returns uuid
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('admin');
  v_id uuid;
  v_code text;
  i integer;
begin
  for i in 1..20 loop
    v_code := private.random_code(6);
    exit when not exists (select 1 from public.events where code = v_code);
  end loop;
  perform private.engine_on();
  insert into public.events (code, name, description, event_date, is_demo, created_by)
  values (v_code, trim(p_name), coalesce(trim(p_description), ''), p_event_date, coalesce(p_is_demo, false), v_uid)
  returning id into v_id;
  insert into public.event_settings (event_id) values (v_id);
  perform private.log(v_id, 'admin', v_uid, 'event_created', jsonb_build_object('name', p_name, 'is_demo', p_is_demo));
  return v_id;
end;
$$;

create or replace function public.admin_duplicate_event(p_source uuid, p_name text, p_as_demo boolean default false)
returns uuid
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('admin');
  src public.events%rowtype;
  v_id uuid;
begin
  select * into src from public.events where id = p_source;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0001';
  end if;
  v_id := public.admin_create_event(p_name, src.description, src.event_date, p_as_demo);
  update public.events set logo_path = src.logo_path where id = v_id;
  update public.event_settings t set
    vote_seconds = o.vote_seconds, transition_seconds = o.transition_seconds, countdown_seconds = o.countdown_seconds,
    min_participation_pct = o.min_participation_pct, max_extensions_per_round = o.max_extensions_per_round,
    extension_seconds = o.extension_seconds, allow_early_close = o.allow_early_close, auto_advance = o.auto_advance,
    repeat_pending_at_end = o.repeat_pending_at_end, tiebreak_draw_enabled = o.tiebreak_draw_enabled,
    sounds_enabled = o.sounds_enabled, music_enabled = o.music_enabled, animations_level = o.animations_level,
    data_retention_days = o.data_retention_days
  from public.event_settings o where o.event_id = p_source and t.event_id = v_id;
  perform private.log(v_id, 'admin', v_uid, 'event_duplicated', jsonb_build_object('source', p_source));
  return v_id;
end;
$$;

create or replace function public.admin_archive_event(p_event uuid, p_archive boolean)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('admin');
begin
  update public.events set archived_at = case when p_archive then now() else null end where id = p_event;
  perform private.log(p_event, 'admin', v_uid, case when p_archive then 'event_archived' else 'event_unarchived' end, '{}'::jsonb);
end;
$$;

-- Eliminación definitiva (requiere escribir el código del evento como confirmación).
create or replace function public.admin_delete_event(p_event uuid, p_confirm_code text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('admin');
  e public.events%rowtype;
  v_paths text[];
begin
  select * into e from public.events where id = p_event;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0001';
  end if;
  if upper(trim(coalesce(p_confirm_code, ''))) <> e.code then
    raise exception 'CONFIRMATION_MISMATCH' using errcode = 'P0001';
  end if;
  if e.status not in ('DRAFT', 'LOBBY', 'FINISHED') and not e.is_demo then
    raise exception 'EVENT_IN_PROGRESS' using errcode = 'P0001';
  end if;
  select array_agg(x) into v_paths from (
    select mobile_path x from public.photos where event_id = p_event
    union all select hd_path from public.photos where event_id = p_event
    union all select thumb_path from public.photos where event_id = p_event) q;
  perform private.engine_on();
  perform set_config('zooclick.purge', 'on', true);
  update public.events set current_round_id = null where id = p_event;
  delete from public.events where id = p_event;
  perform private.log(null, 'admin', v_uid, 'event_deleted', jsonb_build_object('event_id', p_event, 'code', e.code, 'name', e.name));
  return jsonb_build_object('deleted', true, 'storage_paths', coalesce(to_jsonb(v_paths), '[]'::jsonb), 'logo_path', e.logo_path);
end;
$$;

-- ---------------------------------------------------------------------
-- Funciones administrativas: códigos de acceso
-- ---------------------------------------------------------------------
-- p_mode: 'missing'  -> solo familias sin credencial activa ni usada
--         'unused'   -> regenera todas las no activadas (revoca códigos previos no usados)
create or replace function public.admin_generate_codes(p_event uuid, p_mode text default 'missing')
returns table (family_id uuid, label text, access_code text)
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('admin');
  f record;
  v_code text;
  e public.events%rowtype;
begin
  select * into e from public.events where id = p_event;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0001';
  end if;
  if e.status not in ('DRAFT', 'LOBBY') then
    raise exception 'CODES_LOCKED' using errcode = 'P0001';
  end if;
  if p_mode not in ('missing', 'unused') then
    raise exception 'INVALID_REQUEST' using errcode = 'P0001';
  end if;

  for f in
    select fa.id, fa.label from public.families fa
    where fa.event_id = p_event
      and not exists (select 1 from public.voter_credentials c where c.family_id = fa.id and c.status = 'used')
      and (p_mode = 'unused' or not exists (
             select 1 from public.voter_credentials c where c.family_id = fa.id and c.status = 'active'))
    order by fa.label
  loop
    update public.voter_credentials set status = 'revoked', revoked_at = now()
    where voter_credentials.family_id = f.id and status = 'active';
    loop
      v_code := 'ZOO-' || private.random_code(6);
      begin
        insert into public.voter_credentials (event_id, family_id, code_hash)
        values (p_event, f.id, private.sha256_hex(v_code));
        exit;
      exception when unique_violation then
        -- colisión improbable: generar otro
      end;
    end loop;
    family_id := f.id;
    label := f.label;
    access_code := v_code;
    return next;
  end loop;
  perform private.log(p_event, 'admin', v_uid, 'access_codes_generated', jsonb_build_object('mode', p_mode));
end;
$$;

-- Transferencia de sesión a otro dispositivo: revoca sesiones y emite un nuevo código de un solo uso.
create or replace function public.admin_transfer_family(p_family uuid)
returns text
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  f public.families%rowtype;
  v_code text;
  v_status text;
begin
  select * into f from public.families where id = p_family;
  if not found then
    raise exception 'FAMILY_NOT_FOUND' using errcode = 'P0001';
  end if;
  select status into v_status from public.events where id = f.event_id;
  if v_status = 'FINISHED' then
    raise exception 'EVENT_FINISHED' using errcode = 'P0001';
  end if;
  update public.voter_sessions set revoked_at = now() where family_id = f.id and revoked_at is null;
  update public.voter_credentials set status = 'revoked', revoked_at = now() where family_id = f.id and status = 'active';
  loop
    v_code := 'ZOO-' || private.random_code(6);
    begin
      insert into public.voter_credentials (event_id, family_id, code_hash, purpose)
      values (f.event_id, f.id, private.sha256_hex(v_code), 'transfer');
      exit;
    exception when unique_violation then
    end;
  end loop;
  perform private.log(f.event_id, 'admin', v_uid, 'family_session_transferred', jsonb_build_object('pseudonym', f.pseudonym));
  return v_code;
end;
$$;

-- Estado de códigos/sesiones por familia (sin revelar códigos).
create or replace function public.admin_family_status(p_event uuid)
returns table (family_id uuid, label text, pseudonym text, code_status text, activated boolean,
               connected boolean, eligible boolean, participants integer)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  perform private.require_admin('operator');
  return query
  select f.id, f.label, f.pseudonym,
    coalesce((select c.status from public.voter_credentials c where c.family_id = f.id
              order by case c.status when 'used' then 0 when 'active' then 1 else 2 end, c.created_at desc limit 1), 'none'),
    exists (select 1 from public.voter_sessions s where s.family_id = f.id and s.revoked_at is null),
    exists (select 1 from public.voter_sessions s where s.family_id = f.id and s.revoked_at is null
            and s.last_seen_at > clock_timestamp() - interval '45 seconds'),
    f.eligible,
    (select count(*)::int from public.participants p where p.family_id = f.id)
  from public.families f where f.event_id = p_event order by f.label;
end;
$$;

-- ---------------------------------------------------------------------
-- Funciones administrativas: control del concurso
-- ---------------------------------------------------------------------
create or replace function private.lock_event(p_event uuid)
returns public.events
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
begin
  select * into e from public.events where id = p_event for no key update;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0001';
  end if;
  if e.archived_at is not null then
    raise exception 'EVENT_ARCHIVED' using errcode = 'P0001';
  end if;
  perform private.engine_on();
  return e;
end;
$$;

create or replace function public.admin_open_lobby(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
begin
  if e.status <> 'DRAFT' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  update public.events set status = 'LOBBY', phase_started_at = clock_timestamp(), phase_ends_at = null where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'lobby_opened', '{}'::jsonb);
end;
$$;

create or replace function public.admin_close_lobby(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
begin
  if e.status <> 'LOBBY' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  update public.events set status = 'DRAFT', phase_started_at = null where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'lobby_closed', '{}'::jsonb);
end;
$$;

-- Inicia el concurso: confirma votantes, congela fotografías, mezcla el orden y programa las rondas.
create or replace function public.admin_start_contest(p_event uuid, p_family_ids uuid[] default null)
returns jsonb
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  s public.event_settings%rowtype;
  v_photos integer;
  v_unassigned integer;
  v_eligible integer;
  v_seed text := encode(extensions.gen_random_bytes(32), 'hex');
  v_order jsonb;
begin
  if e.status <> 'LOBBY' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into s from public.event_settings where event_id = p_event;

  select count(*), count(*) filter (where participant_id is null) into v_photos, v_unassigned
  from public.photos where event_id = p_event;
  if v_photos = 0 then
    raise exception 'NO_PHOTOS' using errcode = 'P0001';
  end if;
  if v_unassigned > 0 then
    raise exception 'PHOTOS_UNASSIGNED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.photos ph join public.participants pa on pa.id = ph.participant_id
             where ph.event_id = p_event and pa.family_id is null) then
    raise exception 'PARTICIPANTS_WITHOUT_FAMILY' using errcode = 'P0001';
  end if;

  -- Listado definitivo de votantes: los indicados o, por defecto, las familias con sesión activa.
  update public.families f set eligible = true, confirmed_at = clock_timestamp()
  where f.event_id = p_event and (
    (p_family_ids is not null and f.id = any (p_family_ids)) or
    (p_family_ids is null and exists (select 1 from public.voter_sessions vs where vs.family_id = f.id and vs.revoked_at is null)));
  select count(*) into v_eligible from public.families where event_id = p_event and eligible;
  if v_eligible = 0 then
    raise exception 'NO_ELIGIBLE_VOTERS' using errcode = 'P0001';
  end if;

  -- Orden aleatorio criptográfico; los identificadores anónimos siguen el orden de presentación.
  with shuffled as (
    select id, row_number() over (order by extensions.gen_random_bytes(16)) as n
    from public.photos where event_id = p_event)
  update public.photos ph set public_number = shuffled.n,
    public_code = 'FOTO-' || lpad(shuffled.n::text, 3, '0')
  from shuffled where shuffled.id = ph.id;

  insert into public.rounds (event_id, kind, photo_id, seq)
  select p_event, 'main', id, public_number from public.photos where event_id = p_event;

  select jsonb_agg(jsonb_build_object('seq', public_number, 'public_code', public_code, 'photo_id', id) order by public_number)
  into v_order from public.photos where event_id = p_event;

  update public.events set status = 'COUNTDOWN', photos_locked_at = clock_timestamp(), shuffle_seed = v_seed,
    current_round_id = null, phase_started_at = clock_timestamp(),
    phase_ends_at = clock_timestamp() + make_interval(secs => s.countdown_seconds)
  where id = p_event;

  perform private.log(p_event, 'admin', v_uid, 'contest_started',
    jsonb_build_object('eligible_families', v_eligible, 'photos', v_photos, 'order', v_order, 'audit_nonce', v_seed,
                       'rules', to_jsonb(s)));
  return jsonb_build_object('eligible_families', v_eligible, 'photos', v_photos);
end;
$$;

create or replace function public.admin_pause(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  v_remaining integer;
begin
  if e.status not in ('COUNTDOWN', 'VOTING', 'ROUND_CLOSED', 'TRANSITION') then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  if e.phase_ends_at is not null then
    v_remaining := greatest(0, floor(extract(epoch from (e.phase_ends_at - clock_timestamp())) * 1000))::int;
  end if;
  if e.status = 'VOTING' then
    update public.rounds set status = 'paused', closes_at = null where id = e.current_round_id;
  end if;
  update public.events set status = 'PAUSED', paused_from = e.status, paused_remaining_ms = v_remaining,
    phase_ends_at = null, phase_started_at = clock_timestamp()
  where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'contest_paused', jsonb_build_object('from', e.status, 'remaining_ms', v_remaining));
end;
$$;

create or replace function public.admin_resume(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  v_ends timestamptz;
begin
  if e.status <> 'PAUSED' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  if e.paused_remaining_ms is not null then
    -- Mínimo 3 segundos al reanudar para que los dispositivos se resincronicen.
    v_ends := clock_timestamp() + make_interval(secs => greatest(e.paused_remaining_ms, 3000) / 1000.0);
  end if;
  if e.paused_from = 'VOTING' then
    update public.rounds set status = 'voting', closes_at = v_ends where id = e.current_round_id;
  end if;
  update public.events set status = e.paused_from, paused_from = null, paused_remaining_ms = null,
    phase_started_at = clock_timestamp(), phase_ends_at = v_ends
  where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'contest_resumed', jsonb_build_object('to', e.paused_from));
end;
$$;

-- Extensión de tiempo: solo si la participación está por debajo del mínimo y quedan extensiones.
create or replace function public.admin_extend_round(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  v_votes integer;
  v_ends timestamptz;
begin
  if e.status not in ('VOTING', 'ROUND_CLOSED') or e.current_round_id is null then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into s from public.event_settings where event_id = p_event;
  select * into r from public.rounds where id = e.current_round_id for no key update;
  if r.status not in ('voting', 'closed') then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  if r.extensions_used >= s.max_extensions_per_round then
    raise exception 'NO_EXTENSIONS_LEFT' using errcode = 'P0001';
  end if;
  v_votes := private.round_counts(r.id);
  if v_votes >= private.min_required(r.eligible_count, s.min_participation_pct) then
    raise exception 'PARTICIPATION_ALREADY_MET' using errcode = 'P0001';
  end if;

  if e.status = 'VOTING' then
    v_ends := e.phase_ends_at + make_interval(secs => s.extension_seconds);
  else
    v_ends := clock_timestamp() + make_interval(secs => s.extension_seconds);
  end if;
  update public.rounds set status = 'voting', closes_at = v_ends, closed_at = null,
    extensions_used = extensions_used + 1 where id = r.id;
  update public.events set status = 'VOTING', phase_ends_at = v_ends,
    phase_started_at = case when e.status = 'VOTING' then e.phase_started_at else clock_timestamp() end
  where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'round_extended',
    jsonb_build_object('round_id', r.id, 'seq', r.seq, 'seconds', s.extension_seconds, 'votes', v_votes));
end;
$$;

-- Cierre anticipado: únicamente si todos los votantes habilitados ya votaron y la regla lo permite.
create or replace function public.admin_close_round_early(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
begin
  if e.status <> 'VOTING' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into s from public.event_settings where event_id = p_event;
  select * into r from public.rounds where id = e.current_round_id;
  if not s.allow_early_close then
    raise exception 'EARLY_CLOSE_DISABLED' using errcode = 'P0001';
  end if;
  if private.round_counts(r.id) < r.eligible_count then
    raise exception 'NOT_ALL_VOTED' using errcode = 'P0001';
  end if;
  perform private.close_round(p_event, 'admin_early_close');
  perform private.log(p_event, 'admin', v_uid, 'round_closed_early', jsonb_build_object('round_id', r.id));
end;
$$;

-- Avanzar desde una ronda cerrada. Con participación insuficiente exige marcarla como pendiente.
create or replace function public.admin_advance(p_event uuid, p_mark_pending boolean default false)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
begin
  if e.status = 'TRANSITION' then
    perform private.open_next_round(p_event);
    perform private.log(p_event, 'admin', v_uid, 'transition_skipped', '{}'::jsonb);
    return;
  end if;
  if e.status <> 'ROUND_CLOSED' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into s from public.event_settings where event_id = p_event;
  select * into r from public.rounds where id = e.current_round_id;
  if r.votes_count < private.min_required(r.eligible_count, s.min_participation_pct) then
    if not p_mark_pending then
      raise exception 'LOW_PARTICIPATION' using errcode = 'P0001';
    end if;
    update public.rounds set status = 'pending' where id = r.id;
    perform private.log(p_event, 'admin', v_uid, 'round_marked_pending',
      jsonb_build_object('round_id', r.id, 'seq', r.seq, 'votes', r.votes_count, 'eligible', r.eligible_count));
  end if;
  update public.events set status = 'TRANSITION', phase_started_at = clock_timestamp(),
    phase_ends_at = clock_timestamp() + make_interval(secs => s.transition_seconds)
  where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'round_advanced', jsonb_build_object('round_id', r.id));
end;
$$;

create or replace function public.admin_set_auto_advance(p_event uuid, p_enabled boolean)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
begin
  perform private.engine_on();
  update public.event_settings set auto_advance = p_enabled where event_id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'auto_advance_changed', jsonb_build_object('enabled', p_enabled));
end;
$$;

-- Repetir manualmente una ronda pendiente (conserva los votos ya emitidos; no se elimina ninguno).
create or replace function public.admin_repeat_round(p_event uuid, p_round uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  r public.rounds%rowtype;
begin
  if e.status <> 'CALCULATING' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into r from public.rounds where id = p_round and event_id = p_event for no key update;
  if not found or r.status <> 'pending' then
    raise exception 'ROUND_NOT_PENDING' using errcode = 'P0001';
  end if;
  update public.rounds set repeat_count = repeat_count + 1, extensions_used = 0 where id = r.id;
  perform private.log(p_event, 'admin', v_uid, 'round_repeated', jsonb_build_object('round_id', r.id, 'seq', r.seq));
  perform private.open_round(p_event, r.id);
end;
$$;

create or replace function public.admin_calculate_results(p_event uuid)
returns jsonb
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  v_res jsonb;
  v_top3 jsonb;
  v_version integer;
  v_pending integer;
begin
  if e.status not in ('CALCULATING', 'TIEBREAK') then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select count(*) into v_pending from public.rounds where event_id = p_event and status <> 'closed';
  if v_pending > 0 then
    raise exception 'PENDING_ROUNDS' using errcode = 'P0001';
  end if;

  v_res := private.compute_ranking(p_event, true);
  perform private.engine_on();

  if v_res ->> 'status' = 'tiebreak_required' then
    update public.events set status = 'TIEBREAK', phase_started_at = clock_timestamp(), phase_ends_at = null where id = p_event;
    perform private.log(p_event, 'admin', v_uid, 'results_tiebreak_required', v_res);
    return v_res;
  elsif v_res ->> 'status' <> 'ok' then
    perform private.log(p_event, 'admin', v_uid, 'results_unresolved', v_res);
    return v_res;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'place', (x ->> 'position')::int,
      'photo_id', x ->> 'photo_id',
      'public_code', x ->> 'public_code',
      'average_display', x ->> 'average_display',
      'average_exact', x ->> 'average_exact',
      'valid_votes', (x ->> 'valid_votes')::int,
      'eligible_voters', (x ->> 'eligible_voters')::int,
      'criterion', x ->> 'criterion') order by (x ->> 'position')::int), '[]'::jsonb)
  into v_top3
  from jsonb_array_elements(v_res -> 'rankings') x
  where (x ->> 'position')::int <= 3 and (x ->> 'valid_votes')::int > 0;

  select coalesce(max(version), 0) + 1 into v_version from public.final_results where event_id = p_event;
  insert into public.final_results (event_id, version, is_final, rankings, top3, sha256, locked_at)
  values (p_event, v_version, true, v_res -> 'rankings', v_top3,
          encode(extensions.digest(convert_to((v_res -> 'rankings')::text, 'UTF8'), 'sha256'), 'hex'), clock_timestamp());

  update public.events set status = 'RESULTS_READY', phase_started_at = clock_timestamp(), phase_ends_at = null where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'results_finalized', jsonb_build_object('version', v_version, 'top3', v_top3));
  return jsonb_build_object('status', 'ok', 'version', v_version);
end;
$$;

create or replace function public.admin_start_tiebreak(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  s public.event_settings%rowtype;
  tb public.tiebreak_rounds%rowtype;
begin
  if e.status <> 'TIEBREAK' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into s from public.event_settings where event_id = p_event;
  select * into tb from public.tiebreak_rounds where event_id = p_event and status = 'pending'
  order by created_at limit 1 for no key update;
  if not found then
    raise exception 'NO_PENDING_TIEBREAK' using errcode = 'P0001';
  end if;
  update public.tiebreak_rounds set status = 'running', started_at = clock_timestamp() where id = tb.id;
  insert into public.rounds (event_id, kind, tiebreak_round_id, photo_id, seq, eligible_count)
  select p_event, 'tiebreak', tb.id, x, row_number() over (order by extensions.gen_random_bytes(16)),
         cardinality(tb.eligible_family_ids)
  from unnest(tb.photo_ids) x;
  update public.events set status = 'COUNTDOWN', current_round_id = null, phase_started_at = clock_timestamp(),
    phase_ends_at = clock_timestamp() + make_interval(secs => s.countdown_seconds)
  where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'tiebreak_started',
    jsonb_build_object('tiebreak_id', tb.id, 'photos', tb.photo_ids, 'eligible', cardinality(tb.eligible_family_ids),
                       'excluded', cardinality(tb.excluded_family_ids)));
end;
$$;

-- ---------------------------------------------------------------------
-- Premiación
-- ---------------------------------------------------------------------
create or replace function private.has_place(p_event uuid, p_place integer)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.final_results fr, jsonb_array_elements(fr.top3) t
                 where fr.event_id = p_event and fr.is_final and (t ->> 'place')::int = p_place);
$$;

create or replace function public.admin_start_awards(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
begin
  if e.status <> 'RESULTS_READY' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  update public.events set status = 'AWARDS', awards_step = 0, phase_started_at = clock_timestamp() where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'awards_started', '{}'::jsonb);
end;
$$;

-- Revela la siguiente posición (3º -> 2º -> 1º -> podio). Salta posiciones inexistentes.
create or replace function public.admin_awards_next(p_event uuid)
returns smallint
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
  v_step smallint := e.awards_step;
begin
  if e.status <> 'AWARDS' or e.awards_step >= 4 then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  loop
    v_step := v_step + 1;
    exit when v_step >= 4 or private.has_place(p_event, 4 - v_step);
  end loop;
  update public.events set awards_step = v_step, phase_started_at = clock_timestamp() where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'awards_revealed', jsonb_build_object('step', v_step));
  return v_step;
end;
$$;

create or replace function public.admin_awards_replay(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
begin
  if e.status not in ('AWARDS', 'FINISHED') or e.awards_step < 4 then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  update public.events set awards_replay = awards_replay + 1, phase_started_at = clock_timestamp() where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'podium_replayed', '{}'::jsonb);
end;
$$;

create or replace function public.admin_finish(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.lock_event(p_event);
begin
  if e.status <> 'AWARDS' or e.awards_step < 4 then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  update public.events set status = 'FINISHED', phase_started_at = clock_timestamp() where id = p_event;
  update public.voter_sessions set revoked_at = now() where event_id = p_event and revoked_at is null;
  perform private.log(p_event, 'admin', v_uid, 'contest_finished', '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- Paneles y reportes administrativos
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard(p_event uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
begin
  perform private.require_admin('operator');
  select * into e from public.events where id = p_event;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'status', e.status,
    'participants', (select count(*) from public.participants where event_id = p_event),
    'participants_without_family', (select count(*) from public.participants where event_id = p_event and family_id is null),
    'participants_without_photo', (select count(*) from public.participants pa where pa.event_id = p_event
                                   and not exists (select 1 from public.photos ph where ph.participant_id = pa.id)),
    'families', (select count(*) from public.families where event_id = p_event),
    'families_with_code', (select count(distinct family_id) from public.voter_credentials where event_id = p_event and status in ('active', 'used')),
    'families_activated', (select count(distinct family_id) from public.voter_sessions where event_id = p_event and revoked_at is null),
    'families_eligible', (select count(*) from public.families where event_id = p_event and eligible),
    'families_connected', private.connected_families(p_event),
    'photos', (select count(*) from public.photos where event_id = p_event),
    'photos_unassigned', (select count(*) from public.photos where event_id = p_event and participant_id is null),
    'votes', (select count(*) from public.votes where event_id = p_event),
    'tiebreak_votes', (select count(*) from public.tiebreak_votes where event_id = p_event),
    'rounds_total', (select count(*) from public.rounds where event_id = p_event and kind = 'main'),
    'rounds_closed', (select count(*) from public.rounds where event_id = p_event and kind = 'main' and status = 'closed'),
    'rounds_pending', (select count(*) from public.rounds where event_id = p_event and status = 'pending'),
    'failed_activations_10m', (select count(*) from public.audit_logs where event_id = p_event
                               and action = 'voter_activation_failed' and created_at > now() - interval '10 minutes'),
    'server_time', clock_timestamp());
end;
$$;

create or replace function public.admin_round_overview(p_event uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  v_next uuid;
  v_current jsonb;
  v_next_j jsonb;
begin
  perform private.require_admin('operator');
  select * into e from public.events where id = p_event;
  select * into s from public.event_settings where event_id = p_event;
  if e.current_round_id is not null then
    select * into r from public.rounds where id = e.current_round_id;
    select jsonb_build_object(
      'round_id', r.id, 'seq', r.seq, 'kind', r.kind, 'status', r.status,
      'photo_id', ph.id, 'public_code', ph.public_code, 'thumb_path', ph.thumb_path, 'mobile_path', ph.mobile_path,
      'eligible', r.eligible_count, 'votes', private.round_counts(r.id),
      'min_required', private.min_required(r.eligible_count, s.min_participation_pct),
      'extensions_used', r.extensions_used, 'max_extensions', s.max_extensions_per_round,
      'repeat_count', r.repeat_count, 'closes_at', r.closes_at)
    into v_current from public.photos ph where ph.id = r.photo_id;
  end if;
  v_next := private.next_scheduled_round(p_event);
  if v_next is not null then
    select jsonb_build_object('round_id', rr.id, 'seq', rr.seq, 'kind', rr.kind, 'public_code', ph.public_code,
                              'thumb_path', ph.thumb_path)
    into v_next_j from public.rounds rr join public.photos ph on ph.id = rr.photo_id where rr.id = v_next;
  end if;
  return jsonb_build_object(
    'status', e.status,
    'paused_from', e.paused_from,
    'current', v_current,
    'next', v_next_j,
    'auto_advance', s.auto_advance,
    'allow_early_close', s.allow_early_close,
    'connected', private.connected_families(p_event),
    'eligible_families', (select count(*) from public.families where event_id = p_event and eligible),
    'pending_rounds', coalesce((select jsonb_agg(jsonb_build_object(
        'round_id', pr.id, 'seq', pr.seq, 'kind', pr.kind, 'public_code', ph.public_code,
        'votes', pr.votes_count, 'eligible', pr.eligible_count) order by pr.seq)
      from public.rounds pr join public.photos ph on ph.id = pr.photo_id
      where pr.event_id = p_event and pr.status = 'pending'), '[]'::jsonb),
    'rounds_done', (select count(*) from public.rounds where event_id = p_event and kind = 'main' and status in ('closed', 'pending')),
    'rounds_total', (select count(*) from public.rounds where event_id = p_event and kind = 'main'),
    'tiebreaks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'status', status, 'photos', cardinality(photo_ids),
        'positions', positions_affected, 'eligible', cardinality(eligible_family_ids), 'draws', jsonb_array_length(draw_results))
        order by created_at) from public.tiebreak_rounds where event_id = p_event), '[]'::jsonb),
    'awards_step', e.awards_step,
    'has_final', exists (select 1 from public.final_results where event_id = p_event and is_final),
    'server_time', clock_timestamp());
end;
$$;

create or replace function public.admin_export_results(p_event uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  fr public.final_results%rowtype;
begin
  perform private.require_admin('admin');
  select * into fr from public.final_results where event_id = p_event and is_final;
  if not found then
    raise exception 'RESULTS_NOT_READY' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'version', fr.version, 'sha256', fr.sha256, 'locked_at', fr.locked_at,
    'rows', (select jsonb_agg(x || jsonb_build_object('participant_name', pa.full_name, 'participant_code', pa.internal_code)
                              order by (x ->> 'position')::int, x ->> 'public_code')
             from jsonb_array_elements(fr.rankings) x
             left join public.participants pa on pa.id = (x ->> 'participant_id')::uuid));
end;
$$;

create or replace function public.admin_export_audit(p_event uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  perform private.require_admin('admin');
  return jsonb_build_object(
    'votes', coalesce((select jsonb_agg(jsonb_build_object(
        'server_ts', va.server_ts, 'pseudonym', va.family_pseudonym, 'public_code', ph.public_code,
        'round_seq', r.seq, 'round_kind', r.kind, 'action', va.action, 'old_score', va.old_score,
        'new_score', va.new_score, 'reason', va.reason) order by va.id)
      from public.vote_audit va
      left join public.photos ph on ph.id = va.photo_id
      left join public.rounds r on r.id = va.round_id
      where va.event_id = p_event), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(jsonb_build_object(
        'created_at', al.created_at, 'actor_type', al.actor_type, 'actor_id', al.actor_id,
        'action', al.action, 'details', al.details) order by al.id)
      from public.audit_logs al where al.event_id = p_event), '[]'::jsonb));
end;
$$;
