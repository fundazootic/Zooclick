-- =====================================================================
-- Migración 0005: modo demostración (aislado de eventos reales) y permisos
-- =====================================================================

create or replace function private.require_demo(p_event uuid)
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
  if not e.is_demo then
    -- Nunca se generan datos ni votos simulados en un concurso real.
    raise exception 'DEMO_ONLY' using errcode = 'P0001';
  end if;
  perform private.engine_on();
  return e;
end;
$$;

-- Crea participantes y familias ficticias.
create or replace function public.admin_seed_demo(p_event uuid, p_participants integer default 60)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('admin');
  e public.events%rowtype := private.require_demo(p_event);
  v_names text[] := array['Sofía','Mateo','Valentina','Santiago','Isabella','Samuel','Mariana','Sebastián','Luciana','Tomás',
                          'Salomé','Emiliano','Antonella','Jacobo','Gabriela','Martín','Sara','Matías','Victoria','Juan José'];
  v_animals text[] := array['Jaguar','Cóndor','Tucán','Oso','Mono','Rana','Tortuga','Guacamaya','Danta','Nutria'];
  v_family uuid;
  i integer;
begin
  if e.status <> 'DRAFT' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  if p_participants < 2 or p_participants > 120 then
    raise exception 'INVALID_REQUEST' using errcode = 'P0001';
  end if;
  for i in 1..p_participants loop
    -- Cada 10 niños, dos hermanos comparten familia (para probar bloqueos de foto propia).
    if i % 10 <> 0 or v_family is null then
      insert into public.families (event_id, label, is_simulated)
      values (p_event, 'Familia ' || v_animals[1 + (i % 10)] || ' ' || lpad(i::text, 2, '0'), true)
      returning id into v_family;
    end if;
    insert into public.participants (event_id, family_id, full_name, internal_code, reveal_name_authorized)
    values (p_event, v_family, v_names[1 + (i % 20)] || ' Demo ' || i, 'DEMO-' || lpad(i::text, 3, '0'), i % 3 <> 0);
  end loop;
  perform private.log(p_event, 'admin', v_uid, 'demo_seeded', jsonb_build_object('participants', p_participants));
  return jsonb_build_object('participants', p_participants,
                            'families', (select count(*) from public.families where event_id = p_event));
end;
$$;

-- Activa sesiones simuladas para todas las familias ficticias.
create or replace function public.admin_demo_activate_all(p_event uuid)
returns integer
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.require_demo(p_event);
  f record;
  v_count integer := 0;
  v_cred uuid;
begin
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
  -- Mantener "conectadas" a las familias simuladas.
  update public.voter_sessions set last_seen_at = clock_timestamp()
  where event_id = p_event and device_label = 'simulado' and revoked_at is null;
  perform private.log(p_event, 'admin', v_uid, 'demo_sessions_activated', jsonb_build_object('count', v_count));
  return v_count;
end;
$$;

-- Votos simulados para la ronda actual. Escenarios: 'random', 'tie' (fuerza empates), 'low' (baja participación).
create or replace function public.admin_demo_simulate_votes(p_event uuid, p_scenario text default 'random')
returns integer
language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.require_demo(p_event);
  r public.rounds%rowtype;
  tb public.tiebreak_rounds%rowtype;
  f record;
  v_score integer;
  v_count integer := 0;
  v_pct integer := case p_scenario when 'low' then 50 else 100 end;
begin
  if e.status <> 'VOTING' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into r from public.rounds where id = e.current_round_id for share;
  if r.status <> 'voting' or clock_timestamp() >= r.closes_at then
    raise exception 'ROUND_CLOSED' using errcode = 'P0001';
  end if;
  if r.kind = 'tiebreak' then
    select * into tb from public.tiebreak_rounds where id = r.tiebreak_round_id;
  end if;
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
  loop
    continue when get_byte(extensions.gen_random_bytes(1), 0) % 100 >= v_pct;
    if p_scenario = 'tie' then
      v_score := case when r.kind = 'tiebreak' then 4 when r.seq <= 2 then 5 else 1 + get_byte(extensions.gen_random_bytes(1), 0) % 4 end;
    else
      -- Distribución sesgada hacia calificaciones altas (niños generosos).
      v_score := (array[1,2,2,3,3,3,4,4,4,4,5,5,5,5,5])[1 + get_byte(extensions.gen_random_bytes(1), 0) % 15];
    end if;
    if r.kind = 'main' then
      insert into public.votes (event_id, round_id, photo_id, family_id, score, idempotency_key)
      values (p_event, r.id, r.photo_id, f.id, v_score, gen_random_uuid());
    else
      insert into public.tiebreak_votes (event_id, tiebreak_round_id, round_id, photo_id, family_id, score, idempotency_key)
      values (p_event, r.tiebreak_round_id, r.id, r.photo_id, f.id, v_score, gen_random_uuid());
    end if;
    insert into public.vote_audit (event_id, round_id, photo_id, family_pseudonym, is_tiebreak, action, new_score, reason)
    values (p_event, r.id, r.photo_id, f.pseudonym, r.kind = 'tiebreak', 'insert', v_score, 'demo_simulated');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Reinicia la demostración a borrador conservando participantes y fotografías.
create or replace function public.admin_reset_demo(p_event uuid)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := private.require_admin('operator');
  e public.events%rowtype := private.require_demo(p_event);
begin
  perform set_config('zooclick.purge', 'on', true);
  update public.events set current_round_id = null where id = p_event;
  delete from public.final_results where event_id = p_event;
  delete from public.vote_audit where event_id = p_event;
  delete from public.votes where event_id = p_event;
  delete from public.tiebreak_votes where event_id = p_event;
  delete from public.rounds where event_id = p_event;
  delete from public.tiebreak_rounds where event_id = p_event;
  update public.families set eligible = false, confirmed_at = null where event_id = p_event;
  update public.photos set public_code = null, public_number = null where event_id = p_event;
  update public.events set status = 'DRAFT', paused_from = null, phase_started_at = null, phase_ends_at = null,
    paused_remaining_ms = null, photos_locked_at = null, shuffle_seed = null, awards_step = 0
  where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'demo_reset', '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos de ejecución: nada es ejecutable por defecto.
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- Público (proyector y celulares).
grant execute on function public.server_time() to anon, authenticated;
grant execute on function public.get_public_state(text) to anon, authenticated;
grant execute on function public.get_round_progress(text) to anon, authenticated;
grant execute on function public.activate_voter(text, text, text) to anon, authenticated;
grant execute on function public.get_voter_state(text) to anon, authenticated;
grant execute on function public.cast_vote(text, uuid, integer, uuid) to anon, authenticated;
grant execute on function public.tick_event(text) to anon, authenticated;
grant execute on function public.photo_object_viewable(text) to anon, authenticated;

-- Funciones usadas por políticas RLS.
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_full_admin() to authenticated;

-- Administración (cada función valida internamente el rol).
grant execute on function
  public.admin_create_event(text, text, date, boolean),
  public.admin_duplicate_event(uuid, text, boolean),
  public.admin_archive_event(uuid, boolean),
  public.admin_delete_event(uuid, text),
  public.admin_generate_codes(uuid, text),
  public.admin_transfer_family(uuid),
  public.admin_family_status(uuid),
  public.admin_open_lobby(uuid),
  public.admin_close_lobby(uuid),
  public.admin_start_contest(uuid, uuid[]),
  public.admin_pause(uuid),
  public.admin_resume(uuid),
  public.admin_extend_round(uuid),
  public.admin_close_round_early(uuid),
  public.admin_advance(uuid, boolean),
  public.admin_set_auto_advance(uuid, boolean),
  public.admin_repeat_round(uuid, uuid),
  public.admin_calculate_results(uuid),
  public.admin_start_tiebreak(uuid),
  public.admin_start_awards(uuid),
  public.admin_awards_next(uuid),
  public.admin_awards_replay(uuid),
  public.admin_finish(uuid),
  public.admin_dashboard(uuid),
  public.admin_round_overview(uuid),
  public.admin_export_results(uuid),
  public.admin_export_audit(uuid),
  public.admin_seed_demo(uuid, integer),
  public.admin_demo_activate_all(uuid),
  public.admin_demo_simulate_votes(uuid, text),
  public.admin_reset_demo(uuid)
to authenticated;
