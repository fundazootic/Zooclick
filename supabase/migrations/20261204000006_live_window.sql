-- =====================================================================
-- Migración 0011: ventana de "conectado" más corta para la participación mínima
--
-- Con 45 s, un celular que se bloqueó seguía contando en la base de las
-- 2-3 fotos siguientes y la ronda podía quedar por debajo del mínimo.
-- Ahora se cuentan los celulares vistos en los últimos 25 s (el latido es
-- cada 10 s). Estar fuera de la base nunca impide votar.
-- =====================================================================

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
      -- El latido del celular es cada 10 s; se consideran conectados los vistos en 25 s
      -- (tolera dos latidos perdidos). Quien no cuenta en la base puede votar igual.
      select (not e.is_demo and st.access_mode = 'general') into v_live
      from public.events e join public.event_settings st on st.event_id = e.id where e.id = p_event;
      select count(*) into v_eligible from public.families f
      where f.event_id = p_event and f.eligible
        and (not v_live or exists (
          select 1 from public.voter_sessions vs
          where vs.family_id = f.id and vs.revoked_at is null
            and vs.last_seen_at > clock_timestamp() - interval '25 seconds'))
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

revoke execute on function private.open_round(uuid, uuid) from public, anon, authenticated;
