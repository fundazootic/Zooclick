-- =====================================================================
-- Migración 0008: compatibilidad con pg-safeupdate (Supabase)
--
-- Supabase rechaza cualquier UPDATE/DELETE sin cláusula WHERE
-- ("UPDATE requires a WHERE clause"). private.compute_ranking tenía dos
-- UPDATE sobre su tabla temporal sin WHERE, lo que impedía calcular los
-- resultados. Se redefine la función, idéntica salvo por esas cláusulas.
-- =====================================================================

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

revoke execute on function private.compute_ranking(uuid, boolean) from public, anon, authenticated;
