/**
 * Prueba de carga: 100 familias votando simultáneamente durante varias rondas consecutivas,
 * con cambios de voto, reintentos idempotentes y cierres de ronda que ocurren mientras
 * hay votos en vuelo. Verifica que no se pierdan votos, no haya duplicados ni votos tardíos
 * y que la clasificación sea consistente.
 *
 * Ejecutar con: npm run test:load  (levanta PostgreSQL local; ver scripts/test-db.sh)
 */
import { ANON, SUPER, createFixture, expirePhase, pool, publicState, q, randomUUID, rpc } from '../helpers';

const FAMILIES = Number(process.env.LOAD_FAMILIES ?? 100);
const ROUNDS = Number(process.env.LOAD_ROUNDS ?? 12);

interface Accepted {
  family: number;
  roundId: string;
  score: number;
  revision: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const percentile = (arr: number[], p: number) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};

async function main() {
  const t0 = Date.now();
  console.info(`Preparando evento con ${FAMILIES} familias...`);
  const f = await createFixture({
    participants: FAMILIES,
    activate: 'all',
    settings: { min_participation_pct: 0, vote_seconds: 60, auto_advance: true },
  });
  await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
  await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
  await expirePhase(f);

  const latencies: number[] = [];
  const accepted: Accepted[] = [];
  let rejectedClosed = 0;
  let replays = 0;
  let errors = 0;
  let rateLimited = 0;

  for (let round = 1; round <= ROUNDS; round++) {
    const st = await publicState(f.code);
    if (st.status !== 'VOTING') throw new Error(`Ronda ${round}: estado inesperado ${st.status}`);
    const roundId: string = st.round_id;

    // Cierre programado mientras los votos siguen llegando.
    const closeAfter = 120 + Math.floor(Math.random() * 80);
    const closer = (async () => {
      await sleep(closeAfter);
      await expirePhase(f);
    })();

    await Promise.all(
      f.families.map(async (fam, i) => {
        const attempts = 1 + Math.floor(Math.random() * 3);
        for (let a = 0; a < attempts; a++) {
          await sleep(Math.floor(Math.random() * 220));
          const score = 1 + Math.floor(Math.random() * 5);
          const key = randomUUID();
          const send = async () => {
            const start = performance.now();
            const res = await rpc<any>(ANON, 'cast_vote', {
              p_token: fam.token,
              p_round_id: roundId,
              p_score: score,
              p_idempotency_key: key,
            });
            latencies.push(performance.now() - start);
            return res;
          };
          try {
            const res = await send();
            if (res.ok) {
              accepted.push({ family: i, roundId, score: res.score, revision: res.revision });
              // Reintento idempotente (simula reconexión): no debe crear otra revisión.
              if (Math.random() < 0.15) {
                const again = await send();
                if (again.ok && again.replay) replays++;
                else if (again.ok) throw new Error('El reintento idempotente creó una nueva revisión');
              }
            } else if (res.error === 'ROUND_CLOSED' || res.error === 'ROUND_NOT_CURRENT') {
              rejectedClosed++;
            } else if (res.error === 'RATE_LIMITED') {
              rateLimited++;
            } else if (res.error !== 'OWN_PHOTO') {
              errors++;
              console.error('Error inesperado', res);
            }
          } catch (e) {
            errors++;
            console.error(e);
          }
        }
      }),
    );
    await closer;
    // Avanzar la transición hacia la siguiente ronda.
    const after = await publicState(f.code);
    if (after.status === 'TRANSITION') await expirePhase(f);
    process.stdout.write(`  ronda ${round}/${ROUNDS} completada\n`);
  }

  // ------------------------- Verificaciones -------------------------
  const failures: string[] = [];
  const rounds = await q<{ id: string; votes_count: number; closed_at: Date; status: string }>(
    SUPER,
    "select id, votes_count, closed_at, status from public.rounds where event_id = $1 and status = 'closed'",
    [f.eventId],
  );
  for (const r of rounds) {
    const rows = await q<{ family_id: string; score: number; revision: number; updated_at: Date }>(
      SUPER,
      'select family_id, score, revision, updated_at from public.votes where round_id = $1',
      [r.id],
    );
    if (rows.length !== r.votes_count) failures.push(`Ronda ${r.id}: votes_count ${r.votes_count} ≠ filas ${rows.length}`);
    const fams = new Set(rows.map((x) => x.family_id));
    if (fams.size !== rows.length) failures.push(`Ronda ${r.id}: votos duplicados por familia`);
    for (const row of rows) {
      if (row.updated_at > r.closed_at) failures.push(`Ronda ${r.id}: voto registrado después del cierre`);
    }
    // Cada voto aceptado debe estar reflejado: la fila final corresponde a la revisión aceptada más alta.
    const acc = accepted.filter((a) => a.roundId === r.id);
    const byFamily = new Map<number, Accepted>();
    for (const a of acc) {
      const prev = byFamily.get(a.family);
      if (!prev || a.revision > prev.revision) byFamily.set(a.family, a);
    }
    if (byFamily.size !== rows.length) failures.push(`Ronda ${r.id}: aceptados ${byFamily.size} ≠ filas ${rows.length} (votos perdidos)`);
    for (const [famIdx, a] of byFamily) {
      const row = rows.find((x) => x.family_id === f.families[famIdx]!.id);
      if (!row) failures.push(`Ronda ${r.id}: voto aceptado no encontrado`);
      else if (row.score !== a.score || row.revision !== a.revision)
        failures.push(`Ronda ${r.id}: la última selección no coincide (${row.score}/${row.revision} vs ${a.score}/${a.revision})`);
    }
  }
  const [audit] = await q<{ c: number }>(
    SUPER,
    "select count(*)::int c from public.vote_audit where event_id = $1 and action in ('insert', 'update')",
    [f.eventId],
  );
  if (audit!.c !== accepted.length) failures.push(`Auditoría: ${audit!.c} registros ≠ ${accepted.length} votos aceptados`);

  console.info('\n================ RESULTADOS DE CARGA ================');
  console.info(`Familias simultáneas:       ${FAMILIES}`);
  console.info(`Rondas consecutivas:        ${rounds.length}`);
  console.info(`Votos aceptados:            ${accepted.length}`);
  console.info(`Reintentos idempotentes:    ${replays}`);
  console.info(`Rechazados por cierre:      ${rejectedClosed}`);
  console.info(`Limitados por sesión:       ${rateLimited}`);
  console.info(`Errores inesperados:        ${errors}`);
  console.info(`Latencia cast_vote p50/p95/p99 (ms): ${percentile(latencies, 50).toFixed(1)} / ${percentile(latencies, 95).toFixed(1)} / ${percentile(latencies, 99).toFixed(1)}`);
  console.info(`Duración total:             ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (failures.length || errors) {
    console.error('\nFALLÓ:\n' + failures.slice(0, 20).join('\n'));
    process.exitCode = 1;
  } else {
    console.info('\nOK: sin votos perdidos, sin duplicados, sin votos tardíos, auditoría consistente.');
  }
  await pool.end();
}

main().catch(async (e) => {
  console.error(e);
  process.exitCode = 1;
  await pool.end();
});
