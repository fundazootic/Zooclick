-- =====================================================================
-- Migración 0010: fotografías sin participante asociado
--
-- Ya no es obligatorio asociar cada foto a un niño para iniciar el concurso.
-- Una foto sin participante se presenta y premia solo con su código
-- anónimo (FOTO-NNN), sin nombre, y nadie queda excluido de calificarla.
-- =====================================================================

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
  v_eligible integer;
  v_seed text := encode(extensions.gen_random_bytes(32), 'hex');
  v_order jsonb;
begin
  if e.status <> 'LOBBY' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  select * into s from public.event_settings where event_id = p_event;

  select count(*) into v_photos
  from public.photos where event_id = p_event;
  if v_photos = 0 then
    raise exception 'NO_PHOTOS' using errcode = 'P0001';
  end if;
  -- Las fotos pueden no tener un niño asociado (se presentan solo con su código FOTO-NNN).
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

revoke execute on function public.admin_start_contest(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.admin_start_contest(uuid, uuid[]) to authenticated;
