-- =====================================================================
-- Migración 0006: invitados y piloto automático en eventos de DEMOSTRACIÓN
--
-- * join_demo_guest: en un evento de demostración cualquier persona que
--   escanee el QR puede participar sin código familiar (se crea una familia
--   "Invitado N"). En eventos reales esta función siempre se rechaza.
-- * Piloto automático: las familias simuladas votan solas, de forma
--   escalonada durante cada ronda, para mostrar la dinámica en vivo.
-- =====================================================================

alter table public.events add column if not exists demo_autopilot boolean not null default false;

-- ---------------------------------------------------------------------
-- Ingreso de invitados (solo demostración)
-- ---------------------------------------------------------------------
create or replace function public.join_demo_guest(p_event_code text, p_device_label text default '')
returns jsonb
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_ip text := private.client_ip();
  e public.events%rowtype;
  v_family uuid;
  v_label text;
  v_n integer;
  v_cred uuid;
  v_token text;
  i integer;
begin
  if not private.rate_limit_hit('demo-guest-ip:' || v_ip, 60, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  select * into e from public.events
  where code = upper(trim(coalesce(p_event_code, ''))) and archived_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'EVENT_NOT_FOUND');
  end if;
  if not e.is_demo then
    -- En un concurso real solo se ingresa con el código familiar de un solo uso.
    return jsonb_build_object('ok', false, 'error', 'DEMO_ONLY');
  end if;
  if e.status = 'FINISHED' then
    return jsonb_build_object('ok', false, 'error', 'EVENT_FINISHED');
  end if;
  if not private.rate_limit_hit('demo-guest-ev:' || e.id, 500, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  perform private.engine_on();
  select count(*) into v_n from public.families where event_id = e.id and label like 'Invitado %';
  for i in 1..20 loop
    v_n := v_n + 1;
    v_label := 'Invitado ' || v_n;
    -- Si el concurso ya inició, el invitado vota desde la siguiente fotografía.
    insert into public.families (event_id, label, eligible, confirmed_at)
    values (e.id, v_label, e.photos_locked_at is not null,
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

  perform private.log(e.id, 'voter', v_family, 'demo_guest_joined', jsonb_build_object('label', v_label));
  return jsonb_build_object('ok', true, 'session_token', v_token, 'family_label', v_label, 'event_code', e.code);
end;
$$;

-- ---------------------------------------------------------------------
-- Piloto automático
-- ---------------------------------------------------------------------
-- Conecta (crea sesiones) para las familias simuladas que aún no tienen.
create or replace function private.demo_connect_simulated(p_event uuid)
returns integer
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  f record;
  v_cred uuid;
  v_count integer := 0;
begin
  perform private.engine_on();
  for f in select id from public.families fa where fa.event_id = p_event and fa.is_simulated
           and not exists (select 1 from public.voter_sessions s where s.family_id = fa.id and s.revoked_at is null)
  loop
    update public.voter_credentials set status = 'revoked', revoked_at = now() where family_id = f.id and status = 'active';
    insert into public.voter_credentials (event_id, family_id, code_hash, status, used_at)
    values (p_event, f.id, private.sha256_hex(encode(extensions.gen_random_bytes(32), 'hex')), 'used', now())
    returning id into v_cred;
    insert into public.voter_sessions (event_id, family_id, credential_id, token_hash, device_label)
    values (p_event, f.id, v_cred, private.sha256_hex(encode(extensions.gen_random_bytes(32), 'hex')), 'simulado');
    v_count := v_count + 1;
  end loop;
  update public.voter_sessions set last_seen_at = clock_timestamp()
  where event_id = p_event and device_label = 'simulado' and revoked_at is null;
  return v_count;
end;
$$;

-- Votos escalonados de las familias simuladas en la ronda abierta.
-- Cada familia vota cuando transcurre "su" fracción del tiempo (entre 8 % y 80 %),
-- de modo que el contador de votos sube progresivamente en la pantalla gigante.
create or replace function private.demo_autovote(p_event uuid)
returns integer
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  e public.events%rowtype;
  s public.event_settings%rowtype;
  r public.rounds%rowtype;
  tb public.tiebreak_rounds%rowtype;
  f record;
  v_frac numeric;
  v_score integer;
  v_count integer := 0;
  v_ins integer;
begin
  select * into e from public.events where id = p_event;
  if not found or not e.is_demo or not e.demo_autopilot or e.status <> 'VOTING' or e.current_round_id is null then
    return 0;
  end if;
  select * into s from public.event_settings where event_id = p_event;
  select * into r from public.rounds where id = e.current_round_id for share skip locked;
  if not found or r.status <> 'voting' or clock_timestamp() >= r.closes_at then
    return 0;
  end if;
  if r.kind = 'tiebreak' then
    select * into tb from public.tiebreak_rounds where id = r.tiebreak_round_id;
  end if;
  v_frac := 1 - extract(epoch from (r.closes_at - clock_timestamp())) / greatest(s.vote_seconds, 1);

  perform private.engine_on();
  update public.voter_sessions set last_seen_at = clock_timestamp()
  where event_id = p_event and device_label = 'simulado' and revoked_at is null;

  for f in
    select fa.id, fa.pseudonym from public.families fa
    where fa.event_id = p_event and fa.is_simulated and fa.eligible
      and (r.kind = 'tiebreak' or not exists (
        select 1 from public.photos ph join public.participants pa on pa.id = ph.participant_id
        where ph.id = r.photo_id and pa.family_id = fa.id))
      and (r.kind = 'main' or fa.id = any (tb.eligible_family_ids))
      and not exists (select 1 from public.votes v where v.round_id = r.id and v.family_id = fa.id)
      and not exists (select 1 from public.tiebreak_votes v where v.round_id = r.id and v.family_id = fa.id)
      and v_frac >= 0.08 + (('x' || substr(md5(fa.id::text || r.id::text), 1, 6))::bit(24)::integer % 73) / 100.0
  loop
    v_score := (array[1,2,2,3,3,3,4,4,4,4,5,5,5,5,5])[1 + get_byte(extensions.gen_random_bytes(1), 0) % 15];
    if r.kind = 'main' then
      insert into public.votes (event_id, round_id, photo_id, family_id, score, idempotency_key)
      values (p_event, r.id, r.photo_id, f.id, v_score, gen_random_uuid())
      on conflict do nothing;
    else
      insert into public.tiebreak_votes (event_id, tiebreak_round_id, round_id, photo_id, family_id, score, idempotency_key)
      values (p_event, r.tiebreak_round_id, r.id, r.photo_id, f.id, v_score, gen_random_uuid())
      on conflict do nothing;
    end if;
    get diagnostics v_ins = row_count;
    if v_ins > 0 then
      insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, is_tiebreak, action, new_score, reason)
      values (p_event, r.id, r.photo_id, f.pseudonym, r.kind = 'tiebreak', 'insert', v_score, 'demo_autopilot');
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.admin_demo_set_autopilot(p_event uuid, p_on boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.require_demo(p_event);
  v_connected integer := 0;
begin
  update public.events set demo_autopilot = coalesce(p_on, false) where id = p_event;
  if p_on then
    v_connected := private.demo_connect_simulated(p_event);
  end if;
  perform private.log(p_event, 'admin', v_uid, 'demo_autopilot', jsonb_build_object('on', p_on, 'connected', v_connected));
  return jsonb_build_object('autopilot', p_on, 'connected', v_connected);
end;
$$;

-- tick_event: igual que antes y, en demostraciones con piloto automático, votos simulados.
create or replace function public.tick_event(p_event_code text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_status text;
  v_auto boolean;
begin
  select id, status, is_demo and demo_autopilot into v_id, v_status, v_auto from public.events
  where code = upper(trim(p_event_code)) and archived_at is null;
  if v_id is null then
    return null;
  end if;
  if v_status in ('COUNTDOWN', 'VOTING', 'TRANSITION') then
    perform private.tick(v_id);
  end if;
  if v_auto then
    begin
      perform private.demo_autovote(v_id);
    exception when others then
      -- La simulación nunca debe impedir el avance del concurso.
      null;
    end;
  end if;
  return public.get_public_state(p_event_code);
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke execute on function public.join_demo_guest(text, text) from public, anon, authenticated;
revoke execute on function public.admin_demo_set_autopilot(uuid, boolean) from public, anon, authenticated;
revoke execute on function private.demo_connect_simulated(uuid) from public, anon, authenticated;
revoke execute on function private.demo_autovote(uuid) from public, anon, authenticated;

grant execute on function public.join_demo_guest(text, text) to anon, authenticated;
grant execute on function public.admin_demo_set_autopilot(uuid, boolean) to authenticated;
grant execute on function public.tick_event(text) to anon, authenticated;
