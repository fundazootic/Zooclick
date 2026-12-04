-- =====================================================================
-- Migración 0009: robustez con ~60 personas en simultáneo (código general)
--
-- * join_event: las entradas simultáneas se numeran en orden (bloqueo
--   transaccional breve por evento) en lugar de competir por la misma
--   etiqueta "Participante N" (antes, con muchas entradas exactamente
--   simultáneas, algunas podían agotar los reintentos).
-- * open_round: en eventos reales con código general, la participación
--   mínima se calcula sobre las personas conectadas al abrir la foto
--   (latido en los últimos 45 s). Los votos de quien se reconecta cuentan.
-- =====================================================================

create or replace function public.join_event(p_event_code text, p_name text default null, p_device_label text default '')
returns jsonb
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_ip text := private.client_ip();
  e public.events%rowtype;
  s public.event_settings%rowtype;
  v_name text;
  v_base text;
  v_label text;
  v_n integer;
  v_family uuid;
  v_cred uuid;
  v_token text;
  i integer;
begin
  -- La IP solo limita abusos (muchas personas pueden compartir la red Wi-Fi del zoológico).
  if not private.rate_limit_hit('join-ip:' || v_ip, 400, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  select * into e from public.events
  where code = upper(trim(coalesce(p_event_code, ''))) and archived_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'EVENT_NOT_FOUND');
  end if;
  select * into s from public.event_settings where event_id = e.id;
  if not e.is_demo and s.access_mode <> 'general' then
    return jsonb_build_object('ok', false, 'error', 'FAMILY_CODE_REQUIRED');
  end if;
  if e.status = 'FINISHED' then
    return jsonb_build_object('ok', false, 'error', 'EVENT_FINISHED');
  end if;
  if not private.rate_limit_hit('join-ev:' || e.id, 1500, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  if s.ask_voter_name then
    v_name := regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'), '\s+', ' ', 'g');
    v_name := trim(v_name);
    if char_length(v_name) < 2 or char_length(v_name) > 40 then
      return jsonb_build_object('ok', false, 'error', 'NAME_REQUIRED');
    end if;
    v_base := v_name;
  else
    v_base := case when e.is_demo then 'Invitado' else 'Participante' end;
  end if;

  perform private.engine_on();
  -- Asignación de números en orden: si 60 personas pulsan a la vez, cada una
  -- espera unos milisegundos su turno en lugar de chocar por la misma etiqueta.
  perform pg_advisory_xact_lock(hashtextextended('zooclick:join:' || e.id::text, 0));
  if s.ask_voter_name then
    v_n := 0;   -- "Ana", "Ana (2)", "Ana (3)"…
  else
    select count(*) into v_n from public.families where event_id = e.id and label like v_base || ' %';
  end if;
  for i in 1..25 loop
    if s.ask_voter_name then
      v_label := case when v_n = 0 then v_base else v_base || ' (' || (v_n + 1) || ')' end;
    else
      v_label := v_base || ' ' || (v_n + 1);
    end if;
    v_n := v_n + 1;
    -- Si el concurso ya inició, se vota desde la siguiente fotografía.
    insert into public.families (event_id, label, eligible, confirmed_at)
    values (e.id, left(v_label, 80), e.photos_locked_at is not null,
            case when e.photos_locked_at is not null then clock_timestamp() end)
    on conflict (event_id, label) do nothing
    returning id into v_family;
    exit when v_family is not null;
  end loop;
  if v_family is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_REQUEST');
  end if;

  insert into public.voter_credentials (event_id, family_id, code_hash, status, purpose, used_at)
  values (e.id, v_family, private.sha256_hex(encode(extensions.gen_random_bytes(32), 'hex')), 'used', 'initial', clock_timestamp())
  returning id into v_cred;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.voter_sessions (event_id, family_id, credential_id, token_hash, device_label)
  values (e.id, v_family, v_cred, private.sha256_hex(v_token), left(coalesce(p_device_label, ''), 120));

  perform private.log(e.id, 'voter', v_family, 'voter_joined_general', jsonb_build_object('label', v_label, 'demo', e.is_demo));
  return jsonb_build_object('ok', true, 'session_token', v_token, 'family_label', v_label, 'event_code', e.code);
end;
$$;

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
  v_live boolean := false;
begin
  perform private.engine_on();
  select * into s from public.event_settings where event_id = p_event;
  select * into r from public.rounds where id = p_round for no key update;

  if r.eligible_count is null then
    if r.kind = 'main' then
      -- Con el código general (evento real) la participación mínima se mide sobre quienes
      -- siguen conectados: un celular bloqueado o una entrada duplicada no frena el concurso.
      -- El latido del celular es cada 10 s; se consideran conectados los vistos en 45 s.
      select (not e.is_demo and st.access_mode = 'general') into v_live
      from public.events e join public.event_settings st on st.event_id = e.id where e.id = p_event;
      select count(*) into v_eligible from public.families f
      where f.event_id = p_event and f.eligible
        and (not v_live or exists (
          select 1 from public.voter_sessions vs
          where vs.family_id = f.id and vs.revoked_at is null
            and vs.last_seen_at > clock_timestamp() - interval '45 seconds'))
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

revoke execute on function public.join_event(text, text, text) from public, anon, authenticated;
revoke execute on function private.open_round(uuid, uuid) from public, anon, authenticated;
grant execute on function public.join_event(text, text, text) to anon, authenticated;
