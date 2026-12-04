/**
 * Simulacro del día del evento con CÓDIGO GENERAL (tiempo real, sin atajos):
 *
 * - 60 personas entran casi a la vez con el código del evento (misma red Wi-Fi).
 * - El proyector y el panel invocan tick_event cada segundo; los celulares consultan
 *   el estado público cada 2 s (peor caso: sin Realtime) y envían su latido cada 10 s.
 * - En cada foto cada persona vota tras 0,3-3,5 s; ~20 % cambia su voto, ~4 % se distrae
 *   y no vota; 3 personas bloquean el celular a mitad del concurso; 2 llegan tarde.
 * - Algunas fotos no tienen niño asociado.
 * - Si una ronda no alcanza la participación mínima, el operador pulsa «Siguiente».
 * - Al final: cálculo de resultados, premiación y verificaciones de consistencia.
 *
 * Ejecutar con: bash scripts/test-db.sh sim
 */
import { ANON, SUPER, createFixture, pool, q, randomUUID, rpc } from '../helpers';

const PEOPLE = Number(process.env.SIM_PEOPLE ?? 60);
const PHOTOS = Number(process.env.SIM_PHOTOS ?? 12);
const VOTE_SECONDS = Number(process.env.SIM_VOTE_SECONDS ?? 6);
const SKIP = Number(process.env.SIM_SKIP ?? 0.04); // probabilidad de no votar una foto

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const percentile = (arr: number[], p: number) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! : 0;
};

const lat: Record<string, number[]> = {};
const unexpected: string[] = [];
async function call<T = any>(fn: string, args: Record<string, unknown>, actor = ANON): Promise<T> {
  const t = performance.now();
  try {
    return await rpc<T>(actor, fn, args);
  } finally {
    (lat[fn] ??= []).push(performance.now() - t);
  }
}

interface Person {
  token: string;
  label: string;
  alive: boolean;
  accepted: Map<string, { score: number; revision: number }>;
}

async function main() {
  const t0 = Date.now();
  console.info(`Simulacro: ${PEOPLE} personas, ${PHOTOS} fotos, ${VOTE_SECONDS} s por foto (código general).`);
  const f = await createFixture({
    participants: 0,
    settings: { vote_seconds: VOTE_SECONDS, transition_seconds: 1, countdown_seconds: 3, access_mode: 'general' },
  });
  // Fotos: la mitad con niño asociado (sin familia) y la otra mitad sin asociar.
  for (let i = 0; i < PHOTOS; i++) {
    let participant: string | null = null;
    if (i % 2 === 0) {
      const [pa] = await q<{ id: string }>(
        f.admin,
        'insert into public.participants (event_id, full_name, internal_code, reveal_name_authorized) values ($1, $2, $3, true) returning id',
        [f.eventId, `Niño ${i + 1}`, `S${i + 1}`],
      );
      participant = pa!.id;
    }
    await q(
      f.admin,
      `insert into public.photos (event_id, participant_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
       values ($1, $2, gen_random_uuid()::text, gen_random_uuid()::text, gen_random_uuid()::text, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'image/jpeg', 800, 600, 1000, 2000)`,
      [f.eventId, participant],
    );
  }
  await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });

  // ---------------- Ingreso: 60 personas en ~2 s ----------------
  const people: Person[] = [];
  const join = async () => {
    await sleep(rand(0, 2000));
    const r = await call('join_event', { p_event_code: f.code, p_name: null, p_device_label: 'Android · Chrome' });
    if (!r.ok) unexpected.push(`join_event: ${JSON.stringify(r)}`);
    else people.push({ token: r.session_token, label: r.family_label, alive: true, accepted: new Map() });
  };
  const tj = Date.now();
  await Promise.all(Array.from({ length: PEOPLE }, join));
  console.info(`  Ingreso: ${people.length}/${PEOPLE} en ${Date.now() - tj} ms`);
  const labels = new Set(people.map((p) => p.label));
  if (labels.size !== people.length) unexpected.push('Etiquetas repetidas al ingresar');

  const started = await call('admin_start_contest', { p_event: f.eventId, p_family_ids: null }, f.admin);
  console.info(`  Concurso iniciado: ${started.eligible_families} votantes habilitados, ${started.photos} fotos`);
  let running = true;
  let manualAdvances = 0;
  const operatorActions: Record<string, number> = {};
  const statusLog: string[] = [];

  // ---------------- Proyector y panel: tick cada segundo ----------------
  const ticker = async (offset: number) => {
    await sleep(offset);
    while (running) {
      const st = await call('tick_event', { p_event_code: f.code }).catch((e) => unexpected.push(`tick: ${e.message}`));
      if (st && statusLog.at(-1) !== st.status) statusLog.push(st.status);
      await sleep(1000);
    }
  };
  const tickers = [ticker(0), ticker(500), call('get_round_progress', { p_event_code: f.code })];

  // ---------------- Operador ----------------
  const operator = (async () => {
    while (running) {
      const st = await call('get_public_state', { p_event_code: f.code });
      if (st.status === 'ROUND_CLOSED') {
        await sleep(800); // tiempo de reacción del operador
        // Igual que el panel: «Siguiente» si se alcanzó el mínimo; si no, «Extender tiempo»
        // mientras queden extensiones y, por último, «Marcar pendiente y avanzar».
        const ov = await call('admin_round_overview', { p_event: f.eventId }, f.admin);
        const cur = ov?.current;
        const low = cur ? cur.votes < cur.min_required : false;
        const action = !low ? 'next' : cur.max_extensions - cur.extensions_used > 0 ? 'extend' : 'pending';
        operatorActions[action] = (operatorActions[action] ?? 0) + 1;
        const fn = action === 'extend' ? 'admin_extend_round' : 'admin_advance';
        const args = action === 'extend' ? { p_event: f.eventId } : { p_event: f.eventId, p_mark_pending: action === 'pending' };
        await call(fn, args, f.admin).catch((e) => {
          if (!/INVALID_STATE/.test(e.message)) unexpected.push(`${fn}: ${e.message}`);
        });
        manualAdvances++;
      }
      if (st.status === 'CALCULATING') running = false;
      await sleep(700);
    }
  })();

  // ---------------- Celulares ----------------
  const phone = async (p: Person, idx: number) => {
    let lastRound: string | null = null;
    let lastPhase = '';
    let lastBeat = 0;
    while (running && p.alive) {
      const st = await call('get_public_state', { p_event_code: f.code });
      const now = Date.now();
      if (now - lastBeat > 10_000 || st.round_id !== lastRound) {
        lastBeat = now;
        const v = await call('get_voter_state', { p_token: p.token });
        if (!v.ok) unexpected.push(`get_voter_state ${p.label}: ${v.error}`);
      }
      const phaseKey = `${st.round_id}:${st.phase_started_at}`;
      if (st.status === 'VOTING' && st.round_id && phaseKey !== lastPhase && !p.accepted.has(st.round_id)) {
        lastPhase = phaseKey;
        lastRound = st.round_id;
        const roundId: string = st.round_id;
        if (Math.random() >= SKIP) {
          void (async () => {
            await sleep(rand(300, 3500));
            const attempts = Math.random() < 0.2 ? 2 : 1;
            for (let a = 0; a < attempts; a++) {
              const score = 1 + Math.floor(Math.random() * 5);
              const r = await call('cast_vote', { p_token: p.token, p_round_id: roundId, p_score: score, p_idempotency_key: randomUUID() });
              if (r.ok) p.accepted.set(roundId, { score: r.score, revision: r.revision });
              else if (!['ROUND_CLOSED', 'ROUND_NOT_CURRENT', 'NOT_ELIGIBLE'].includes(r.error)) unexpected.push(`cast_vote ${p.label}: ${r.error}`);
              if (a === 0 && attempts > 1) await sleep(rand(300, 1200));
            }
          })();
        }
      }
      // Tres personas bloquean el celular a la mitad del concurso.
      if (idx < 3 && st.status === 'VOTING' && (st.round_number ?? 0) >= PHOTOS / 2) p.alive = false;
      await sleep(2000);
    }
  };
  const phones = people.map((p, i) => phone(p, i));

  // Dos personas llegan con el concurso en curso.
  const late = (async () => {
    await sleep(VOTE_SECONDS * 3000);
    for (let i = 0; i < 2; i++) {
      const r = await call('join_event', { p_event_code: f.code, p_name: null, p_device_label: 'iOS · Safari' });
      if (!r.ok) unexpected.push(`join tardío: ${r.error}`);
      else {
        const p: Person = { token: r.session_token, label: r.family_label, alive: true, accepted: new Map() };
        people.push(p);
        phones.push(phone(p, 1000 + i));
      }
    }
  })();

  const deadline = Date.now() + (PHOTOS * (VOTE_SECONDS + 6) + 60) * 1000;
  while (running && Date.now() < deadline) await sleep(500);
  if (running) unexpected.push('El concurso no terminó en el tiempo esperado');
  running = false;
  await Promise.all([operator, late, ...tickers, ...phones]);
  await sleep(4000); // votos en vuelo

  // ---------------- Resultados y premiación ----------------
  const tc = performance.now();
  const before = await call('get_public_state', { p_event_code: f.code });
  if (before.status !== 'CALCULATING')
    unexpected.push(`Al terminar el tiempo el estado era ${before.status} (foto ${before.round_number}/${before.total_rounds})`);
  const res = await call('admin_calculate_results', { p_event: f.eventId }, f.admin).catch((e) => ({ status: e.message }));
  const calcMs = performance.now() - tc;
  if (res.status !== 'ok') unexpected.push(`Cálculo: ${JSON.stringify(res)}`);
  await call('admin_start_awards', { p_event: f.eventId }, f.admin).catch((e) => unexpected.push(`awards: ${e.message}`));
  for (let i = 0; i < 4; i++) await call('admin_awards_next', { p_event: f.eventId }, f.admin).catch(() => undefined);
  const finalState = await call('get_public_state', { p_event_code: f.code });

  // ---------------- Verificaciones ----------------
  const failures = [...unexpected];
  const rounds = await q<{ id: string; votes_count: number; eligible_count: number; closed_at: Date; status: string }>(
    SUPER,
    "select id, votes_count, eligible_count, closed_at, status from public.rounds where event_id = $1 and kind = 'main' order by seq",
    [f.eventId],
  );
  if (rounds.length !== PHOTOS) failures.push(`Rondas ${rounds.length} ≠ fotos ${PHOTOS}`);
  let totalVotes = 0;
  for (const r of rounds) {
    if (r.status !== 'closed') failures.push(`Ronda ${r.id} no cerrada (${r.status})`);
    const rows = await q<{ family_id: string; score: number; revision: number; updated_at: Date }>(
      SUPER,
      'select family_id, score, revision, updated_at from public.votes where round_id = $1',
      [r.id],
    );
    totalVotes += rows.length;
    if (rows.length !== r.votes_count) failures.push(`Ronda ${r.id}: votes_count ${r.votes_count} ≠ filas ${rows.length}`);
    if (new Set(rows.map((x) => x.family_id)).size !== rows.length) failures.push(`Ronda ${r.id}: votos duplicados`);
    for (const row of rows) if (row.updated_at > r.closed_at) failures.push(`Ronda ${r.id}: voto después del cierre`);
    const accepted = people.filter((p) => p.accepted.has(r.id)).length;
    if (accepted !== rows.length) failures.push(`Ronda ${r.id}: aceptados ${accepted} ≠ guardados ${rows.length} (votos perdidos)`);
  }
  const exp = await call('admin_export_results', { p_event: f.eventId }, f.admin).catch(() => null);
  if (!exp || exp.rows.length !== PHOTOS) failures.push('La exportación de resultados no incluye todas las fotos');
  if (finalState.status !== 'AWARDS' || !Array.isArray(finalState.awards) || finalState.awards.length === 0)
    failures.push(`Premiación: estado ${finalState.status}, ${finalState.awards?.length ?? 0} ganadores visibles`);

  console.info(`\nResultados del simulacro (${((Date.now() - t0) / 1000).toFixed(1)} s):`);
  console.info(`  Personas que entraron:        ${people.length}`);
  console.info(`  Votos guardados:              ${totalVotes} en ${rounds.length} fotos`);
  console.info(`  Elegibles por foto:           ${rounds.map((r) => r.eligible_count).join(' ')}`);
  console.info(`  Votos por foto:               ${rounds.map((r) => r.votes_count).join(' ')}`);
  console.info(`  Intervenciones del operador: ${manualAdvances} ${JSON.stringify(operatorActions)}`);
  console.info(`  Cálculo de resultados:        ${calcMs.toFixed(0)} ms`);
  console.info(`  Fases observadas:             ${statusLog.join(' → ')}`);
  for (const [fn, arr] of Object.entries(lat).sort()) {
    console.info(
      `  ${fn.padEnd(22)} n=${String(arr.length).padStart(5)}  p50 ${percentile(arr, 50).toFixed(1)} ms  p95 ${percentile(arr, 95).toFixed(1)} ms  p99 ${percentile(arr, 99).toFixed(1)} ms`,
    );
  }
  await pool.end();
  if (failures.length) {
    console.error('\nFALLÓ:\n - ' + [...new Set(failures)].slice(0, 30).join('\n - '));
    process.exit(1);
  }
  console.info('\nOK: todos entraron, ningún voto perdido ni duplicado, ninguno tardío; resultados y premiación correctos.');
}

main().catch(async (e) => {
  console.error(e);
  await pool.end();
  process.exit(1);
});
