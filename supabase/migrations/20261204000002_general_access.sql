-- =====================================================================
-- Migración 0007: ingreso con CÓDIGO GENERAL del evento
--
-- * access_mode = 'general' (predeterminado): cualquier persona con el QR o
--   el código del evento entra con un toque. No se necesitan códigos por familia.
-- * access_mode = 'family_codes': el modo anterior, con códigos de un solo uso.
-- * ask_voter_name: opcional (desactivado por defecto). Si se activa, al entrar
--   se pide el nombre y se usa como identificación del votante.
--
-- Nota: con código general los votantes no están vinculados a los niños, por
-- lo que no se puede impedir que alguien califique la foto de su propio hijo.
-- =====================================================================

alter table public.event_settings
  add column if not exists access_mode text not null default 'general'
    check (access_mode in ('general', 'family_codes')),
  add column if not exists ask_voter_name boolean not null default false;

-- La modalidad de ingreso queda fijada al iniciar el concurso (pedir nombre puede cambiarse).
create or replace function private.guard_settings()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_locked boolean;
begin
  if private.engine_active() then
    return new;
  end if;
  select photos_locked_at is not null into v_locked from public.events where id = new.event_id;
  if v_locked and (
       new.vote_seconds <> old.vote_seconds
    or new.transition_seconds <> old.transition_seconds
    or new.countdown_seconds <> old.countdown_seconds
    or new.min_participation_pct <> old.min_participation_pct
    or new.max_extensions_per_round <> old.max_extensions_per_round
    or new.extension_seconds <> old.extension_seconds
    or new.allow_early_close <> old.allow_early_close
    or new.repeat_pending_at_end <> old.repeat_pending_at_end
    or new.tiebreak_draw_enabled <> old.tiebreak_draw_enabled
    or new.access_mode <> old.access_mode) then
    raise exception 'RULES_LOCKED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- Opciones de ingreso (públicas, sin datos privados)
-- ---------------------------------------------------------------------
create or replace function public.get_join_options(p_event_code text)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'event_code', e.code,
    'name', e.name,
    'is_demo', e.is_demo,
    'status', e.status,
    'access_mode', s.access_mode,
    'ask_voter_name', s.ask_voter_name,
    'open_join', e.is_demo or s.access_mode = 'general')
  from public.events e join public.event_settings s on s.event_id = e.id
  where e.code = upper(trim(coalesce(p_event_code, ''))) and e.archived_at is null;
$$;

-- ---------------------------------------------------------------------
-- Ingreso con el código general del evento (o en demostraciones)
-- ---------------------------------------------------------------------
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

-- Compatibilidad con la versión anterior de la app.
create or replace function public.join_demo_guest(p_event_code text, p_device_label text default '')
returns jsonb
language sql volatile security definer
set search_path = public, pg_temp
as $$
  select public.join_event(p_event_code, null, p_device_label);
$$;

-- Inicio del concurso: la regla de "niño con familia" solo aplica con códigos por familia.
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
  -- Con códigos por familia cada niño debe pertenecer a una familia (para bloquear el voto a la foto propia).
  -- Con código general del evento no hay familias predefinidas.
  if s.access_mode = 'family_codes' and exists (
       select 1 from public.photos ph join public.participants pa on pa.id = ph.participant_id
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


-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke execute on function public.get_join_options(text) from public, anon, authenticated;
revoke execute on function public.join_event(text, text, text) from public, anon, authenticated;
grant execute on function public.get_join_options(text) to anon, authenticated;
grant execute on function public.join_event(text, text, text) to anon, authenticated;
grant execute on function public.join_demo_guest(text, text) to anon, authenticated;
grant execute on function public.admin_start_contest(uuid, uuid[]) to authenticated;
