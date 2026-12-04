/**
 * Motor de clasificación de ZooClick (espejo exacto de private.compute_ranking en PostgreSQL).
 *
 * Reglas, en orden:
 *  1. Mayor promedio exacto (suma / votos válidos), sin redondear.
 *  2. Mayor porcentaje de votos de 5 puntos.
 *  3. Mayor porcentaje de votos de 4 puntos.
 *  4. Ronda especial de desempate (solo si el empate afecta el TOP 4 premiado).
 *  5. Sorteo auditable registrado en el servidor.
 *
 * Todas las comparaciones de fracciones se realizan con multiplicación cruzada
 * en BigInt, por lo que no existen errores de punto flotante.
 * Las fotografías sin votos válidos no reciben puntuación y nunca entran al podio.
 */

export type ScoreCounts = readonly [number, number, number, number, number];

export interface PhotoTally {
  photoId: string;
  publicCode: string;
  counts: ScoreCounts;
}

export interface TiebreakInput {
  photoIds: readonly string[];
  /** Conteos de la ronda de desempate por fotografía. */
  counts: Readonly<Record<string, ScoreCounts>>;
  /** Sorteos ya realizados (orden de mejor a peor). */
  draws: readonly { photos: readonly string[]; order: readonly string[] }[];
}

export type Criterion = 'promedio' | 'porcentaje_5' | 'porcentaje_4' | 'ronda_desempate' | 'sorteo' | 'empate' | 'sin_votos';

export interface RankedPhoto {
  photoId: string;
  publicCode: string;
  position: number;
  validVotes: number;
  totalPoints: number;
  averageExact: string | null;
  averageDisplay: string | null;
  counts: ScoreCounts;
  criterion: Criterion;
  drawPosition: number | null;
}

export type RankingResult =
  | { status: 'ok'; rows: RankedPhoto[] }
  | { status: 'tiebreak_required'; groups: string[][] }
  | { status: 'draw_required'; groups: string[][] };

interface Stat {
  n: bigint;
  s: bigint;
  c4: bigint;
  c5: bigint;
}

export function statsOf(counts: ScoreCounts): Stat {
  const n = counts.reduce((a, b) => a + b, 0);
  const s = counts.reduce((acc, c, i) => acc + c * (i + 1), 0);
  return { n: BigInt(n), s: BigInt(s), c4: BigInt(counts[3]), c5: BigInt(counts[4]) };
}

/** Compara a/b contra c/d (b, d > 0). Devuelve >0 si a/b es mayor. */
export function compareFractions(a: bigint, b: bigint, c: bigint, d: bigint): number {
  const left = a * d;
  const right = c * b;
  return left > right ? 1 : left < right ? -1 : 0;
}

/**
 * Compara dos estadísticas por los criterios 1-3. Devuelve >0 si `x` es mejor,
 * junto con el nivel del criterio que los separa (0 si empatan).
 */
export function compareStats(x: Stat, y: Stat): { cmp: number; level: number } {
  const xHas = x.n > 0n;
  const yHas = y.n > 0n;
  if (xHas !== yHas) return { cmp: xHas ? 1 : -1, level: 1 };
  if (!xHas) return { cmp: 0, level: 0 };
  const byAvg = compareFractions(x.s, x.n, y.s, y.n);
  if (byAvg !== 0) return { cmp: byAvg, level: 1 };
  const by5 = compareFractions(x.c5, x.n, y.c5, y.n);
  if (by5 !== 0) return { cmp: by5, level: 2 };
  const by4 = compareFractions(x.c4, x.n, y.c4, y.n);
  if (by4 !== 0) return { cmp: by4, level: 3 };
  return { cmp: 0, level: 0 };
}

/** Redondeo a 2 decimales (mitad hacia arriba) con aritmética entera. */
export function formatAverage(points: number, votes: number): string | null {
  if (votes <= 0) return null;
  const s = BigInt(points);
  const n = BigInt(votes);
  const hundredths = (s * 200n + n) / (2n * n);
  const intPart = hundredths / 100n;
  const frac = (hundredths % 100n).toString().padStart(2, '0');
  return `${intPart}.${frac}`;
}

const sortedKey = (ids: readonly string[]) => [...ids].sort().join('|');

interface Work {
  tally: PhotoTally;
  main: Stat;
  tb: Stat | null;
  drawPos: number | null;
}

function compareWork(a: Work, b: Work, useTb: boolean, useDraw: boolean): { cmp: number; level: number } {
  const m = compareStats(a.main, b.main);
  if (m.cmp !== 0) return m;
  if (useTb) {
    const ta = a.tb ?? { n: 0n, s: 0n, c4: 0n, c5: 0n };
    const tb = b.tb ?? { n: 0n, s: 0n, c4: 0n, c5: 0n };
    const t = compareStats(ta, tb);
    if (t.cmp !== 0) return { cmp: t.cmp, level: 4 };
  }
  if (useDraw && a.drawPos !== b.drawPos) {
    if (a.drawPos === null) return { cmp: -1, level: 5 };
    if (b.drawPos === null) return { cmp: 1, level: 5 };
    return { cmp: a.drawPos < b.drawPos ? 1 : -1, level: 5 };
  }
  return { cmp: 0, level: 0 };
}

/** Agrupa elementos ordenados en grupos de empate y calcula la posición tipo "rank()". */
function groupTies(items: Work[], useTb: boolean, useDraw: boolean): { position: number; members: Work[] }[] {
  const sorted = [...items].sort((a, b) => -compareWork(a, b, useTb, useDraw).cmp || a.tally.publicCode.localeCompare(b.tally.publicCode));
  const groups: { position: number; members: Work[] }[] = [];
  sorted.forEach((w, i) => {
    const last = groups[groups.length - 1];
    if (last && compareWork(last.members[0]!, w, useTb, useDraw).cmp === 0) {
      last.members.push(w);
    } else {
      groups.push({ position: i + 1, members: [w] });
    }
  });
  return groups;
}

/** Puestos premiados: los empates que los afectan se resuelven con desempate y sorteo. */
export const PRIZED_PLACES = 4;

export function rankPhotos(photos: readonly PhotoTally[], tiebreaks: readonly TiebreakInput[] = []): RankingResult {
  const work: Work[] = photos.map((t) => ({ tally: t, main: statsOf(t.counts), tb: null, drawPos: null }));

  // Criterio 4: grupos empatados que afectan el podio necesitan ronda de desempate.
  const g1 = groupTies(work, false, false);
  const missing: string[][] = [];
  const tbByKey = new Map(tiebreaks.map((tb) => [sortedKey(tb.photoIds), tb]));
  const tbOf = new Map<string, TiebreakInput>();
  for (const g of g1) {
    if (g.position > PRIZED_PLACES || g.members.length < 2 || g.members[0]!.main.n === 0n) continue;
    const ids = g.members.map((m) => m.tally.photoId);
    const tb = tbByKey.get(sortedKey(ids));
    if (!tb) {
      missing.push([...ids].sort());
      continue;
    }
    for (const m of g.members) {
      const c = tb.counts[m.tally.photoId] ?? [0, 0, 0, 0, 0];
      m.tb = statsOf(c);
      tbOf.set(m.tally.photoId, tb);
    }
  }
  if (missing.length) return { status: 'tiebreak_required', groups: missing };

  // Criterio 5: sorteo para empates que persisten dentro del podio.
  const g2 = groupTies(work, true, false);
  const drawsNeeded: string[][] = [];
  for (const g of g2) {
    if (g.position > PRIZED_PLACES || g.members.length < 2 || g.members[0]!.main.n === 0n) continue;
    const ids = g.members.map((m) => m.tally.photoId);
    const tb = tbOf.get(ids[0]!);
    const draw = tb?.draws.find((d) => sortedKey(d.photos) === sortedKey(ids));
    if (!draw) {
      drawsNeeded.push([...ids].sort());
      continue;
    }
    for (const m of g.members) {
      const idx = draw.order.indexOf(m.tally.photoId);
      m.drawPos = idx >= 0 ? idx + 1 : null;
    }
  }
  if (drawsNeeded.length) return { status: 'draw_required', groups: drawsNeeded };

  const finalGroups = groupTies(work, true, true);
  const ordered: { w: Work; position: number }[] = [];
  for (const g of finalGroups) {
    const members = [...g.members].sort((a, b) => a.tally.publicCode.localeCompare(b.tally.publicCode));
    for (const m of members) ordered.push({ w: m, position: g.position });
  }

  const rows: RankedPhoto[] = ordered.map(({ w, position }, i) => {
    const prev = ordered[i - 1]?.w;
    const next = ordered[i + 1]?.w;
    const lp = prev ? compareWork(w, prev, true, true).level : null;
    const ln = next ? compareWork(w, next, true, true).level : null;
    let criterion: Criterion;
    if (w.main.n === 0n) criterion = 'sin_votos';
    else if (lp === 0 || ln === 0) criterion = 'empate';
    else {
      const level = Math.max(lp ?? 1, ln ?? 1);
      criterion = (['promedio', 'promedio', 'porcentaje_5', 'porcentaje_4', 'ronda_desempate', 'sorteo'] as const)[level]!;
    }
    const n = Number(w.main.n);
    const s = Number(w.main.s);
    return {
      photoId: w.tally.photoId,
      publicCode: w.tally.publicCode,
      position,
      validVotes: n,
      totalPoints: s,
      averageExact: n > 0 ? `${s}/${n}` : null,
      averageDisplay: formatAverage(s, n),
      counts: w.tally.counts,
      criterion,
      drawPosition: w.drawPos,
    };
  });
  return { status: 'ok', rows };
}

/** Votos mínimos requeridos: techo exacto de habilitados × porcentaje / 100. */
export function minRequiredVotes(eligible: number, pct: number): number {
  return Math.floor((eligible * pct + 99) / 100);
}

export const CRITERION_LABELS: Record<Criterion, string> = {
  promedio: 'Promedio exacto',
  porcentaje_5: '% de votos de 5 puntos',
  porcentaje_4: '% de votos de 4 puntos',
  ronda_desempate: 'Ronda especial de desempate',
  sorteo: 'Sorteo público auditable',
  empate: 'Empate (fuera del podio)',
  sin_votos: 'Sin votos válidos',
};
