import { afterAll, describe, expect, it } from 'vitest';
import { rankPhotos, type ScoreCounts, type TiebreakInput } from '../../src/lib/ranking/engine';
import {
  ANON,
  SUPER,
  createFixture,
  currentPhotoId,
  expirePhase,
  ownerIndexOfCurrent,
  pool,
  publicState,
  q,
  randomUUID,
  rpc,
  vote,
  type Fixture,
} from './helpers';

afterAll(async () => {
  await pool.end();
});

async function startContest(f: Fixture) {
  await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
  await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
  const st = await expirePhase(f); // fin de la cuenta regresiva
  expect(st.status).toBe('VOTING');
  return st;
}

/** Vota en la ronda actual con todas las familias habilitadas usando la función de puntuación dada. */
async function voteAll(f: Fixture, scoreFor: (familyIdx: number) => number | null) {
  const photoId = await currentPhotoId(f);
  const owner = ownerIndexOfCurrent(f, photoId);
  const results = await Promise.all(
    f.families.map(async (fam, i) => {
      if (!fam.token || i === owner) return null;
      const s = scoreFor(i);
      if (s === null) return null;
      return vote(f, i, s);
    }),
  );
  return { photoId, owner, results };
}

async function runAllRounds(f: Fixture, scorer: (photoId: string, familyIdx: number) => number | null) {
  for (let guard = 0; guard < 200; guard++) {
    const st = await publicState(f.code);
    if (st.status === 'VOTING') {
      const photoId = await currentPhotoId(f);
      await voteAll(f, (i) => scorer(photoId, i));
      await expirePhase(f);
    } else if (st.status === 'TRANSITION' || st.status === 'COUNTDOWN') {
      await expirePhase(f);
    } else {
      return st;
    }
  }
  throw new Error('demasiadas iteraciones');
}

describe('votación', () => {
  it('registra, modifica (última selección) y reproduce votos idempotentes', async () => {
    const f = await createFixture({ participants: 4, activate: 'all' });
    await startContest(f);
    const photoId = await currentPhotoId(f);
    const voter = f.families.findIndex((fam) => fam.id !== f.photos.find((p) => p.id === photoId)!.familyId);

    const key = randomUUID();
    const r1 = await vote(f, voter, 3, key);
    expect(r1).toMatchObject({ ok: true, score: 3, revision: 1 });
    const replay = await vote(f, voter, 3, key);
    expect(replay).toMatchObject({ ok: true, revision: 1, replay: true });
    const r2 = await vote(f, voter, 5);
    expect(r2).toMatchObject({ ok: true, score: 5, revision: 2 });

    const rows = await q<{ score: number }>(SUPER, 'select score from public.votes where photo_id = $1', [photoId]);
    expect(rows).toEqual([{ score: 5 }]);
    const audit = await q<{ action: string }>(
      SUPER,
      "select action from public.vote_audit where photo_id = $1 and action <> 'rejected' order by id",
      [photoId],
    );
    expect(audit.map((a) => a.action)).toEqual(['insert', 'idempotent_replay', 'update']);

    const st = await rpc<any>(ANON, 'get_voter_state', { p_token: f.families[voter]!.token });
    expect(st).toMatchObject({ ok: true, my_score: 5, revision: 2, block_reason: null });
  });

  it('rechaza calificaciones fuera de rango, foto propia y rondas no vigentes', async () => {
    const f = await createFixture({ participants: 3, activate: 'all' });
    await startContest(f);
    const photoId = await currentPhotoId(f);
    const owner = ownerIndexOfCurrent(f, photoId);
    const other = (owner + 1) % 3;

    expect(await vote(f, other, 0)).toEqual({ ok: false, error: 'INVALID_SCORE' });
    expect(await vote(f, other, 6)).toEqual({ ok: false, error: 'INVALID_SCORE' });
    expect(await vote(f, owner, 5)).toEqual({ ok: false, error: 'OWN_PHOTO' });
    const ownerState = await rpc<any>(ANON, 'get_voter_state', { p_token: f.families[owner]!.token });
    expect(ownerState.block_reason).toBe('own_photo');

    // Una ronda distinta a la vigente
    const [future] = await q<{ id: string }>(SUPER, "select id from public.rounds where event_id = $1 and status = 'scheduled' limit 1", [f.eventId]);
    const res = await rpc<any>(ANON, 'cast_vote', {
      p_token: f.families[other]!.token,
      p_round_id: future!.id,
      p_score: 4,
      p_idempotency_key: randomUUID(),
    });
    expect(res).toEqual({ ok: false, error: 'ROUND_NOT_CURRENT' });

    const rejected = await q(SUPER, "select reason from public.vote_audit where event_id = $1 and action = 'rejected'", [f.eventId]);
    expect(rejected.length).toBeGreaterThanOrEqual(4);
  });

  it('rechaza votos después del cierre oficial de la ronda', async () => {
    const f = await createFixture({ participants: 3, activate: 'all', settings: { auto_advance: false } });
    const st = await startContest(f);
    const owner = ownerIndexOfCurrent(f, await currentPhotoId(f));
    const other = (owner + 1) % 3;
    await expirePhase(f);
    const late = await rpc<any>(ANON, 'cast_vote', {
      p_token: f.families[other]!.token,
      p_round_id: st.round_id,
      p_score: 5,
      p_idempotency_key: randomUUID(),
    });
    expect(late).toEqual({ ok: false, error: 'ROUND_CLOSED' });
    expect((await publicState(f.code)).status).toBe('ROUND_CLOSED');
  });

  it('rechaza votos de sesiones inválidas y de familias no confirmadas', async () => {
    const f = await createFixture({ participants: 3, activate: 2 });
    await startContest(f); // solo 2 familias con sesión son habilitadas
    const late = await rpc<any>(ANON, 'activate_voter', {
      p_event_code: f.code,
      p_access_code: f.families[2]!.accessCode,
      p_device_label: '',
    });
    expect(late.ok).toBe(true);
    f.families[2]!.token = late.session_token;
    const owner = ownerIndexOfCurrent(f, await currentPhotoId(f));
    if (owner !== 2) {
      expect(await vote(f, 2, 4)).toEqual({ ok: false, error: 'NOT_ELIGIBLE' });
    }
    const bad = await rpc<any>(ANON, 'cast_vote', {
      p_token: 'a'.repeat(64),
      p_round_id: randomUUID(),
      p_score: 5,
      p_idempotency_key: randomUUID(),
    });
    expect(bad).toEqual({ ok: false, error: 'INVALID_SESSION' });
  });

  it('pausa y reanuda conservando el tiempo restante y bloqueando votos en pausa', async () => {
    const f = await createFixture({ participants: 3, activate: 'all' });
    await startContest(f);
    const owner = ownerIndexOfCurrent(f, await currentPhotoId(f));
    const other = (owner + 1) % 3;
    await rpc(f.admin, 'admin_pause', { p_event: f.eventId });
    const paused = await publicState(f.code);
    expect(paused.status).toBe('PAUSED');
    expect(paused.paused_from).toBe('VOTING');
    expect(paused.paused_remaining_ms).toBeGreaterThan(10_000);
    expect(await vote(f, other, 4)).toEqual({ ok: false, error: 'ROUND_CLOSED' });
    // tick no avanza durante la pausa
    expect((await rpc<any>(ANON, 'tick_event', { p_event_code: f.code })).status).toBe('PAUSED');
    await rpc(f.admin, 'admin_resume', { p_event: f.eventId });
    const resumed = await publicState(f.code);
    expect(resumed.status).toBe('VOTING');
    expect(await vote(f, other, 4)).toMatchObject({ ok: true });
  });

  it('cierra anticipadamente cuando todos los habilitados votaron', async () => {
    const f = await createFixture({ participants: 4, activate: 'all' });
    await startContest(f);
    await voteAll(f, () => 4);
    const st = await rpc<any>(ANON, 'tick_event', { p_event_code: f.code });
    expect(st.status).toBe('TRANSITION');
    const progress = await rpc<any>(ANON, 'get_round_progress', { p_event_code: f.code });
    expect(progress.votes).toBe(3);
    expect(progress.round_eligible).toBe(3);
  });

  it('no permite cerrar anticipadamente si faltan votos', async () => {
    const f = await createFixture({ participants: 4, activate: 'all' });
    await startContest(f);
    await expect(rpc(f.admin, 'admin_close_round_early', { p_event: f.eventId })).rejects.toThrow(/NOT_ALL_VOTED/);
  });

  it('bloquea fotografías, participantes y reglas una vez iniciado el concurso', async () => {
    const f = await createFixture({ participants: 3, activate: 'all' });
    await startContest(f);
    await expect(q(f.admin, 'delete from public.photos where id = $1', [f.photos[0]!.id])).rejects.toThrow(/PHOTOS_LOCKED/);
    await expect(
      q(f.admin, "insert into public.participants (event_id, full_name, internal_code) values ($1, 'X', 'NEW1')", [f.eventId]),
    ).rejects.toThrow(/PARTICIPANTS_LOCKED/);
    await expect(q(f.admin, 'update public.event_settings set vote_seconds = 60 where event_id = $1', [f.eventId])).rejects.toThrow(/RULES_LOCKED/);
    // El consentimiento de nombre sí puede cambiarse.
    await q(f.admin, 'update public.participants set reveal_name_authorized = false where id = $1', [f.participants[0]!.id]);
    // El orden aleatorio queda registrado para auditoría.
    const log = await q<{ details: any }>(SUPER, "select details from public.audit_logs where event_id = $1 and action = 'contest_started'", [
      f.eventId,
    ]);
    expect(log[0]!.details.order).toHaveLength(3);
  });
});

describe('participación mínima', () => {
  it('advierte, permite extender, marca pendiente y repite al final sin eliminar votos', async () => {
    const f = await createFixture({ participants: 10, activate: 'all', settings: { min_participation_pct: 90 } });
    await startContest(f);
    const first = await voteAll(f, (i) => (i < 4 ? 5 : null)); // ~4 de 9
    const st = await expirePhase(f);
    expect(st.status).toBe('ROUND_CLOSED');
    await expect(rpc(f.admin, 'admin_advance', { p_event: f.eventId, p_mark_pending: false })).rejects.toThrow(/LOW_PARTICIPATION/);
    await rpc(f.admin, 'admin_extend_round', { p_event: f.eventId });
    expect((await publicState(f.code)).status).toBe('VOTING');
    await expect(rpc(f.admin, 'admin_extend_round', { p_event: f.eventId })).rejects.toThrow(/NO_EXTENSIONS_LEFT/);
    await expirePhase(f);
    await rpc(f.admin, 'admin_advance', { p_event: f.eventId, p_mark_pending: true });

    // Resto de rondas con participación completa
    const end = await runAllRounds(f, (pid) => (pid === first.photoId ? null : 3));
    expect(end.status).toBe('ROUND_CLOSED'); // la ronda pendiente se repitió y volvió a quedar baja
    const [pending] = await q<{ id: string; repeat_count: number; status: string }>(
      SUPER,
      'select id, repeat_count, status from public.rounds where photo_id = $1',
      [first.photoId],
    );
    expect(pending!.repeat_count).toBe(1);
    await rpc(f.admin, 'admin_advance', { p_event: f.eventId, p_mark_pending: true });
    const calc = await expirePhase(f);
    expect(calc.status).toBe('CALCULATING');
    await expect(rpc(f.admin, 'admin_calculate_results', { p_event: f.eventId })).rejects.toThrow(/PENDING_ROUNDS/);

    // Repetición manual: los votos previos se conservan y se completan los faltantes.
    await rpc(f.admin, 'admin_repeat_round', { p_event: f.eventId, p_round: pending!.id });
    await voteAll(f, (i) => (i < 4 ? null : 4));
    const votes = await q<{ score: number }>(SUPER, 'select score from public.votes where photo_id = $1', [first.photoId]);
    expect(votes.filter((v) => v.score === 5)).toHaveLength(first.results.filter(Boolean).length);
    await rpc(ANON, 'tick_event', { p_event_code: f.code });
    const after = await expirePhase(f);
    expect(after.status).toBe('CALCULATING');
    const res = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });
    // Con las demás fotos calificadas igual (3), hay empate en el podio: se exige desempate.
    expect(['ok', 'tiebreak_required']).toContain(res.status);
  });
});

describe('clasificación en el servidor', () => {
  it('coincide con el motor TypeScript en conjuntos aleatorios', async () => {
    for (let trial = 0; trial < 3; trial++) {
      const f = await createFixture({ participants: 12, families: 10, activate: 'all', settings: { min_participation_pct: 50 } });
      await startContest(f);
      const seedScore = (photoId: string, i: number) => {
        const h = [...(photoId + i + trial)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1000003, 7);
        return h % 7 === 0 ? null : 1 + (h % 5);
      };
      const end = await runAllRounds(f, seedScore);
      expect(end.status).toBe('CALCULATING');
      const sqlRes = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });

      const tallies = await q<{ id: string; public_code: string; c: number[] }>(
        SUPER,
        `select ph.id, ph.public_code, array[
           count(*) filter (where v.score = 1), count(*) filter (where v.score = 2), count(*) filter (where v.score = 3),
           count(*) filter (where v.score = 4), count(*) filter (where v.score = 5)]::int[] as c
         from public.photos ph left join public.votes v on v.photo_id = ph.id
         where ph.event_id = $1 group by ph.id, ph.public_code`,
        [f.eventId],
      );
      const ts = rankPhotos(tallies.map((t) => ({ photoId: t.id, publicCode: t.public_code, counts: t.c as unknown as ScoreCounts })));
      if (sqlRes.status === 'tiebreak_required') {
        expect(ts.status).toBe('tiebreak_required');
        continue;
      }
      expect(ts.status).toBe('ok');
      if (ts.status !== 'ok') continue;
      const [fr] = await q<{ rankings: any[] }>(SUPER, 'select rankings from public.final_results where event_id = $1 and is_final', [f.eventId]);
      expect(fr!.rankings.map((r) => [r.public_code, r.position, r.criterion, r.average_display, r.valid_votes])).toEqual(
        ts.rows.map((r) => [r.publicCode, r.position, r.criterion, r.averageDisplay, r.validVotes]),
      );
    }
  });

  it('las fotografías sin votos no reciben puntuación ni entran al podio', async () => {
    const f = await createFixture({ participants: 4, activate: 'all', settings: { min_participation_pct: 0 } });
    await startContest(f);
    const end = await runAllRounds(f, () => null);
    expect(end.status).toBe('CALCULATING');
    const res = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });
    expect(res.status).toBe('ok');
    const [fr] = await q<{ top3: any[]; rankings: any[] }>(SUPER, 'select top3, rankings from public.final_results where event_id = $1', [f.eventId]);
    expect(fr!.top3).toEqual([]);
    expect(fr!.rankings.every((r) => r.average_display === null && r.criterion === 'sin_votos')).toBe(true);
  });
});

describe('desempate, sorteo y premiación', () => {
  it('un empate por el 4º lugar (premiado) exige ronda de desempate', async () => {
    // 6 fotos: tres con promedios distintos y tres empatadas justo en el 4º puesto.
    const f = await createFixture({ participants: 6, activate: 'all' });
    await startContest(f);
    const order = await q<{ photo_id: string }>(SUPER, "select photo_id from public.rounds where event_id = $1 and kind = 'main' order by seq", [
      f.eventId,
    ]);
    const score = new Map(order.map((r, i) => [r.photo_id, [5, 4, 3, 2, 2, 2][i]!]));
    const end = await runAllRounds(f, (photoId) => score.get(photoId)!);
    expect(end.status).toBe('CALCULATING');
    const calc = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });
    expect(calc.status).toBe('tiebreak_required');
    const [tb] = await q<any>(SUPER, 'select photo_ids, positions_affected from public.tiebreak_rounds where event_id = $1', [f.eventId]);
    expect(tb.photo_ids).toHaveLength(3);
    expect(tb.positions_affected).toEqual([4]);
  });

  it('ejecuta la ronda especial, el sorteo auditable y la ceremonia TOP 4', async () => {
    // 6 niños, 6 familias. Forzamos que las 3 primeras fotos presentadas empaten con 5.0.
    const f = await createFixture({ participants: 6, activate: 'all' });
    await startContest(f);
    const roundsOrder = await q<{ photo_id: string; seq: number }>(
      SUPER,
      "select photo_id, seq from public.rounds where event_id = $1 and kind = 'main' order by seq",
      [f.eventId],
    );
    const top = new Set(roundsOrder.slice(0, 3).map((r) => r.photo_id));
    // El resto con promedios distintos (4, 3, 2): el 4º lugar queda definido sin empate.
    const rest = new Map(roundsOrder.slice(3).map((r, k) => [r.photo_id, 4 - k]));
    const end = await runAllRounds(f, (photoId) => (top.has(photoId) ? 5 : rest.get(photoId)!));
    expect(end.status).toBe('CALCULATING');

    const calc1 = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });
    expect(calc1.status).toBe('tiebreak_required');
    expect((await publicState(f.code)).status).toBe('TIEBREAK');
    const [tb] = await q<any>(SUPER, 'select * from public.tiebreak_rounds where event_id = $1', [f.eventId]);
    expect(tb.photo_ids).toHaveLength(3);
    expect(tb.positions_affected).toEqual([1, 2, 3]);
    // Las familias propietarias de las fotos empatadas quedan excluidas.
    const owners = new Set(f.photos.filter((p) => top.has(p.id)).map((p) => p.familyId));
    expect(new Set(tb.excluded_family_ids)).toEqual(owners);
    expect(tb.eligible_family_ids).toHaveLength(3);

    await rpc(f.admin, 'admin_start_tiebreak', { p_event: f.eventId });
    let st = await expirePhase(f);
    expect(st.status).toBe('VOTING');
    expect(st.round_kind).toBe('tiebreak');
    expect(st.total_rounds).toBe(3);
    const excludedIdx = f.families.findIndex((x) => owners.has(x.id));
    expect(await vote(f, excludedIdx, 5)).toEqual({ ok: false, error: 'TIEBREAK_EXCLUDED' });

    // En el desempate todas reciben 4 de todos: persiste el empate -> sorteo.
    for (let i = 0; i < 3; i++) {
      for (const [idx, fam] of f.families.entries()) {
        if (!owners.has(fam.id)) expect(await vote(f, idx, 4)).toMatchObject({ ok: true });
      }
      st = await rpc<any>(ANON, 'tick_event', { p_event_code: f.code }); // cierre anticipado (todos votaron)
      if (st.status === 'TRANSITION') st = await expirePhase(f);
    }
    expect(st.status).toBe('CALCULATING');
    const mainVotesBefore = await q(SUPER, 'select count(*)::int as c from public.votes where event_id = $1', [f.eventId]);

    const calc2 = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });
    expect(calc2.status).toBe('ok');
    const [tbAfter] = await q<any>(SUPER, 'select draw_results from public.tiebreak_rounds where event_id = $1', [f.eventId]);
    expect(tbAfter.draw_results).toHaveLength(1);
    const [fr] = await q<any>(SUPER, 'select * from public.final_results where event_id = $1 and is_final', [f.eventId]);
    expect(fr.top3.map((t: any) => t.place)).toEqual([1, 2, 3, 4]);
    expect(fr.top3.slice(0, 3).every((t: any) => t.criterion === 'sorteo')).toBe(true);
    expect(top.has(fr.top3[3].photo_id)).toBe(false);
    // Los votos originales no se modificaron.
    const mainVotesAfter = await q(SUPER, 'select count(*)::int as c from public.votes where event_id = $1', [f.eventId]);
    expect(mainVotesAfter).toEqual(mainVotesBefore);

    // Resultados inmutables y sorteo no repetible.
    await expect(q(SUPER, "update public.final_results set top3 = '[]' where id = $1", [fr.id])).rejects.toThrow(/RESULTS_IMMUTABLE/);
    await expect(rpc(f.admin, 'admin_calculate_results', { p_event: f.eventId })).rejects.toThrow(/INVALID_STATE/);

    const pub = await publicState(f.code);
    expect(pub.status).toBe('RESULTS_READY');
    expect(pub.extra.draws).toHaveLength(1);
    expect(pub.awards).toEqual([]);

    // Ceremonia controlada manualmente.
    await rpc(f.admin, 'admin_start_awards', { p_event: f.eventId });
    expect((await publicState(f.code)).awards).toEqual([]);
    await rpc(f.admin, 'admin_awards_next', { p_event: f.eventId });
    let a = (await publicState(f.code)).awards;
    expect(a.map((x: any) => x.place)).toEqual([4]);
    await rpc(f.admin, 'admin_awards_next', { p_event: f.eventId });
    a = (await publicState(f.code)).awards;
    expect(a.map((x: any) => x.place)).toEqual([4, 3]);
    // El podio final no puede repetirse ni cerrarse antes de revelar el 1º lugar.
    await expect(rpc(f.admin, 'admin_finish', { p_event: f.eventId })).rejects.toThrow(/INVALID_STATE/);
    await rpc(f.admin, 'admin_awards_next', { p_event: f.eventId });
    await rpc(f.admin, 'admin_awards_next', { p_event: f.eventId });
    a = (await publicState(f.code)).awards;
    expect(a.map((x: any) => x.place)).toEqual([4, 3, 2, 1]);
    expect((await publicState(f.code)).awards_step).toBe(4);
    // Nombres solo con autorización
    for (const w of a) {
      const ph = f.photos.find((p) => p.id === fr.top3.find((t: any) => t.place === w.place).photo_id)!;
      const pi = f.participants.findIndex((x) => x.id === ph.participantId);
      if (pi % 2 === 0) expect(w.name).toMatch(/Niño Secreto/);
      else expect(w.name).toBeNull();
    }
    // La foto ganadora revelada es visible públicamente.
    expect(await rpc<boolean>(ANON, 'photo_object_viewable', { p_name: a[0].photo_hd_path })).toBe(true);
    await rpc(f.admin, 'admin_awards_next', { p_event: f.eventId });
    expect((await publicState(f.code)).awards_step).toBe(5);
    await expect(rpc(f.admin, 'admin_awards_next', { p_event: f.eventId })).rejects.toThrow(/INVALID_STATE/);
    await rpc(f.admin, 'admin_awards_replay', { p_event: f.eventId });
    expect((await publicState(f.code)).awards_replay).toBe(1);
    await rpc(f.admin, 'admin_finish', { p_event: f.eventId });
    expect((await publicState(f.code)).status).toBe('FINISHED');

    // Reportes
    const exp = await rpc<any>(f.admin, 'admin_export_results', { p_event: f.eventId });
    expect(exp.rows).toHaveLength(6);
    expect(exp.rows[0].participant_name).toMatch(/Niño Secreto/);
    const audit = await rpc<any>(f.admin, 'admin_export_audit', { p_event: f.eventId });
    expect(audit.votes.length).toBeGreaterThan(10);
    expect(audit.actions.map((x: any) => x.action)).toEqual(
      expect.arrayContaining(['contest_started', 'round_closed', 'tiebreak_created', 'tiebreak_draw_performed', 'results_finalized']),
    );
    expect(JSON.stringify(audit.votes)).not.toMatch(/Familia/); // solo seudónimos
  });

  it('coincide con el motor TS al aplicar ronda de desempate y sorteo', async () => {
    const f = await createFixture({ participants: 5, activate: 'all' });
    await startContest(f);
    const order = await q<{ photo_id: string }>(SUPER, "select photo_id from public.rounds where event_id = $1 and kind = 'main' order by seq", [
      f.eventId,
    ]);
    const tied = new Set(order.slice(0, 2).map((r) => r.photo_id));
    const rest = order.slice(2).map((r) => r.photo_id);
    await runAllRounds(f, (photoId) => (tied.has(photoId) ? 5 : 1 + rest.indexOf(photoId)));
    expect((await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId })).status).toBe('tiebreak_required');
    await rpc(f.admin, 'admin_start_tiebreak', { p_event: f.eventId });
    await expirePhase(f);
    let i = 0;
    for (;;) {
      const st = await publicState(f.code);
      if (st.status === 'VOTING') {
        const pid = await currentPhotoId(f);
        const [tbr] = await q<any>(SUPER, 'select eligible_family_ids from public.tiebreak_rounds where event_id = $1', [f.eventId]);
        for (const [idx, fam] of f.families.entries()) {
          if (tbr.eligible_family_ids.includes(fam.id)) await vote(f, idx, pid === [...tied][0] ? 5 : 3);
        }
        await expirePhase(f);
      } else if (st.status === 'TRANSITION') await expirePhase(f);
      else break;
      if (++i > 10) throw new Error('loop');
    }
    expect((await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId })).status).toBe('ok');
    const [fr] = await q<any>(SUPER, 'select rankings from public.final_results where event_id = $1', [f.eventId]);
    const tallies = await q<any>(
      SUPER,
      `select ph.id, ph.public_code, array[
         count(v.*) filter (where v.score = 1), count(v.*) filter (where v.score = 2), count(v.*) filter (where v.score = 3),
         count(v.*) filter (where v.score = 4), count(v.*) filter (where v.score = 5)]::int[] as c
       from public.photos ph left join public.votes v on v.photo_id = ph.id where ph.event_id = $1 group by ph.id`,
      [f.eventId],
    );
    const tbCounts = await q<any>(
      SUPER,
      `select photo_id, array[
         count(*) filter (where score = 1), count(*) filter (where score = 2), count(*) filter (where score = 3),
         count(*) filter (where score = 4), count(*) filter (where score = 5)]::int[] as c
       from public.tiebreak_votes where event_id = $1 group by photo_id`,
      [f.eventId],
    );
    const tbInput: TiebreakInput = {
      photoIds: [...tied],
      counts: Object.fromEntries(tbCounts.map((t: any) => [t.photo_id, t.c])),
      draws: [],
    };
    const ts = rankPhotos(
      tallies.map((t: any) => ({ photoId: t.id, publicCode: t.public_code, counts: t.c })),
      [tbInput],
    );
    expect(ts.status).toBe('ok');
    if (ts.status !== 'ok') return;
    expect(fr.rankings.map((r: any) => [r.public_code, r.position, r.criterion])).toEqual(
      ts.rows.map((r) => [r.publicCode, r.position, r.criterion]),
    );
    expect(fr.rankings[0].criterion).toBe('ronda_desempate');
  });
});

describe('modo demostración', () => {
  it('siembra datos ficticios, simula votos y se reinicia sin afectar eventos reales', async () => {
    const f = await createFixture({ participants: 0, isDemo: true });
    const seeded = await rpc<any>(f.admin, 'admin_seed_demo', { p_event: f.eventId, p_participants: 20 });
    expect(seeded.participants).toBe(20);
    // Fotos de demostración
    const parts = await q<{ id: string }>(SUPER, 'select id from public.participants where event_id = $1', [f.eventId]);
    for (const p of parts) {
      await q(
        f.admin,
        `insert into public.photos (event_id, participant_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
         values ($1, $2, gen_random_uuid()::text, gen_random_uuid()::text, gen_random_uuid()::text, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'image/png', 800, 600, 1000, 2000)`,
        [f.eventId, p.id],
      );
    }
    expect(await rpc<number>(f.admin, 'admin_demo_activate_all', { p_event: f.eventId })).toBe(seeded.families);
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    await expirePhase(f);
    const n = await rpc<number>(f.admin, 'admin_demo_simulate_votes', { p_event: f.eventId, p_scenario: 'random' });
    expect(n).toBeGreaterThan(10);
    await rpc(f.admin, 'admin_reset_demo', { p_event: f.eventId });
    const st = await publicState(f.code);
    expect(st.status).toBe('DRAFT');
    const votes = await q(SUPER, 'select 1 from public.votes where event_id = $1', [f.eventId]);
    expect(votes).toHaveLength(0);
  });
});
