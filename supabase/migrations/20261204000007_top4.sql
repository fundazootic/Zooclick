-- =====================================================================
-- Migración 0012: premiación TOP 4
--
-- * Se premian los 4 primeros lugares. Los empates que afectan a los
--   puestos 1-4 se resuelven con ronda especial de desempate y, si
--   persisten, con sorteo auditable (antes solo 1-3).
-- * Ceremonia: paso 1 = 4º lugar, 2 = 3º, 3 = 2º, 4 = 1º, 5 = podio final
--   (antes 1 = 3º … 3 = 1º, 4 = podio).
-- * La columna final_results.top3 conserva su nombre y ahora guarda el TOP 4.
-- =====================================================================

alter table public.events drop constraint if exists events_awards_step_check;
alter table public.events add constraint events_awards_step_check check (awards_step between 0 and 5);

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
          -- Paso 1: 4º lugar · 2: 3º · 3: 2º · 4: 1º · 5: podio completo.
          (t ->> 'place')::int between 1 and 4 and e.awards_step >= 5 - (t ->> 'place')::int)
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

  update _zc_rank set has_votes = n > 0 where photo_id is not null;
  select private.lcm_of(array_agg(n)) into v_k from _zc_rank where n > 0;
  update _zc_rank set
    k1 = case when n > 0 then div(s::numeric * v_k, n) else -1 end,
    k2 = case when n > 0 then div(c5::numeric * v_k, n) else -1 end,
    k3 = case when n > 0 then div(c4::numeric * v_k, n) else -1 end
  where photo_id is not null;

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
    from _zc_rank where has_votes and g1 <= 4 and g1_size > 1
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
                (select array_agg(x::smallint) from generate_series(g.g1, least(4, g.g1 + g.sz - 1)) x),
                v_eligible, v_excluded);
        v_created := v_created + 1;
        perform private.log(p_event, 'system', null, 'tiebreak_created',
          jsonb_build_object('photos', g.photos, 'positions', g.g1 || '-' || least(4, g.g1 + g.sz - 1)));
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
    from _zc_rank where has_votes and g2 <= 4 and g2_size > 1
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
  where (x ->> 'position')::int <= 4 and (x ->> 'valid_votes')::int > 0;

  select coalesce(max(version), 0) + 1 into v_version from public.final_results where event_id = p_event;
  insert into public.final_results (event_id, version, is_final, rankings, top3, sha256, locked_at)
  values (p_event, v_version, true, v_res -> 'rankings', v_top3,
          encode(extensions.digest(convert_to((v_res -> 'rankings')::text, 'UTF8'), 'sha256'), 'hex'), clock_timestamp());

  update public.events set status = 'RESULTS_READY', phase_started_at = clock_timestamp(), phase_ends_at = null where id = p_event;
  perform private.log(p_event, 'admin', v_uid, 'results_finalized', jsonb_build_object('version', v_version, 'top3', v_top3));
  return jsonb_build_object('status', 'ok', 'version', v_version);
end;
$$;

-- Revela la siguiente posición (4º -> 3º -> 2º -> 1º -> podio). Salta posiciones inexistentes.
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
  if e.status <> 'AWARDS' or e.awards_step >= 5 then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  loop
    v_step := v_step + 1;
    exit when v_step >= 5 or private.has_place(p_event, 5 - v_step);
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
  if e.status not in ('AWARDS', 'FINISHED') or e.awards_step < 5 then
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
  if e.status <> 'AWARDS' or e.awards_step < 5 then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  update public.events set status = 'FINISHED', phase_started_at = clock_timestamp() where id = p_event;
  update public.voter_sessions set revoked_at = now() where event_id = p_event and revoked_at is null;
  perform private.log(p_event, 'admin', v_uid, 'contest_finished', '{}'::jsonb);
end;
$$;

-- Eventos que ya estaban en el podio final con la numeración anterior (paso 4).
do $$
begin
  perform private.engine_on();
  update public.events set awards_step = 5
  where status in ('AWARDS', 'FINISHED') and awards_step = 4;
end;
$$;

revoke execute on function private.refresh_public_state(uuid) from public, anon, authenticated;
revoke execute on function private.compute_ranking(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.admin_calculate_results(uuid) from public, anon, authenticated;
revoke execute on function public.admin_awards_next(uuid) from public, anon, authenticated;
revoke execute on function public.admin_awards_replay(uuid) from public, anon, authenticated;
revoke execute on function public.admin_finish(uuid) from public, anon, authenticated;
grant execute on function public.admin_calculate_results(uuid) to authenticated;
grant execute on function public.admin_awards_next(uuid) to authenticated;
grant execute on function public.admin_awards_replay(uuid) to authenticated;
grant execute on function public.admin_finish(uuid) to authenticated;
