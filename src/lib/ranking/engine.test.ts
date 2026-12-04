import { describe, expect, it } from 'vitest';
import { compareFractions, formatAverage, minRequiredVotes, PRIZED_PLACES, rankPhotos, type PhotoTally, type ScoreCounts } from './engine';

const p = (code: string, counts: ScoreCounts): PhotoTally => ({ photoId: code.toLowerCase(), publicCode: code, counts });

/** Construye conteos a partir de una lista de puntuaciones. */
const fromScores = (scores: number[]): ScoreCounts => {
  const c = [0, 0, 0, 0, 0];
  for (const s of scores) c[s - 1]!++;
  return c as unknown as ScoreCounts;
};

describe('aritmética exacta', () => {
  it('compara fracciones con multiplicación cruzada', () => {
    expect(compareFractions(280n, 59n, 270n, 58n)).toBe(1); // 4.745… > 4.655…
    expect(compareFractions(1n, 3n, 2n, 6n)).toBe(0);
    expect(compareFractions(2n, 3n, 3n, 4n)).toBe(-1);
  });

  it('redondea promedios a dos decimales sin punto flotante', () => {
    expect(formatAverage(280, 59)).toBe('4.75');
    expect(formatAverage(270, 58)).toBe('4.66');
    expect(formatAverage(9, 2)).toBe('4.50');
    expect(formatAverage(1, 8)).toBe('0.13'); // 0.125 -> 0.13 (mitad hacia arriba)
    expect(formatAverage(0, 0)).toBeNull();
  });

  it('calcula la participación mínima con techo exacto', () => {
    expect(minRequiredVotes(59, 90)).toBe(54); // ejemplo del enunciado
    expect(minRequiredVotes(60, 90)).toBe(54);
    expect(minRequiredVotes(10, 90)).toBe(9);
    expect(minRequiredVotes(0, 90)).toBe(0);
    expect(minRequiredVotes(7, 100)).toBe(7);
  });
});

describe('clasificación', () => {
  it('construye conteos desde puntuaciones individuales', () => {
    const r = rankPhotos([p('FOTO-001', fromScores([3, 4, 5])), p('FOTO-002', fromScores([5, 5, 4]))]);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rows.map((x) => x.publicCode)).toEqual(['FOTO-002', 'FOTO-001']);
    expect(r.rows[0]!.averageDisplay).toBe('4.67');
  });

  it('ordena por promedio exacto (ejemplo del enunciado)', () => {
    // FOTO-001: 59 votos, 280 puntos. FOTO-002: 58 votos, 270 puntos.
    const A: ScoreCounts = [0, 0, 3, 9, 47];
    const B: ScoreCounts = [0, 0, 4, 12, 42]; // 12+48+210 = 270, n=58
    expect(A.reduce((x, y) => x + y)).toBe(59);
    const r = rankPhotos([p('FOTO-002', B), p('FOTO-001', A)]);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rows.map((x) => x.publicCode)).toEqual(['FOTO-001', 'FOTO-002']);
    expect(r.rows[0]!.averageDisplay).toBe('4.75');
    expect(r.rows[1]!.averageDisplay).toBe('4.66');
  });

  it('no confunde empates afectados por redondeo', () => {
    // 4.666… (14/3) vs 4.67 exacto (467/100): se ven iguales con 2 decimales pero no lo son.
    const x: ScoreCounts = [0, 0, 0, 1, 2]; // 14/3 = 4.6667
    const y: ScoreCounts = [0, 0, 0, 33, 67]; // (132 + 335)/100 = 4.67
    const r = rankPhotos([p('FOTO-001', x), p('FOTO-002', y)]);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rows[0]!.averageDisplay).toBe('4.67');
    expect(r.rows[1]!.averageDisplay).toBe('4.67');
    expect(r.rows[0]!.publicCode).toBe('FOTO-002');
    expect(r.rows[0]!.position).toBe(1);
    expect(r.rows[1]!.position).toBe(2);
    expect(r.rows[0]!.criterion).toBe('promedio');
  });

  it('desempata por porcentaje de cincos y luego de cuatros', () => {
    const a: ScoreCounts = [0, 0, 0, 2, 1]; // 13/3, 1/3 de cincos
    const b: ScoreCounts = [0, 0, 1, 0, 2]; // 13/3, 2/3 de cincos
    const c: ScoreCounts = [0, 0, 0, 0, 0];
    const r = rankPhotos([p('FOTO-001', a), p('FOTO-002', b), p('FOTO-003', c)]);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rows.map((x) => x.publicCode)).toEqual(['FOTO-002', 'FOTO-001', 'FOTO-003']);
    expect(r.rows[0]!.criterion).toBe('porcentaje_5');
    expect(r.rows[2]!.criterion).toBe('sin_votos');
    expect(r.rows[2]!.averageDisplay).toBeNull();
  });

  it('trata cantidades distintas de votos con porcentajes, no con totales', () => {
    const a: ScoreCounts = [0, 0, 0, 1, 1]; // 9/2, 50% cincos, 50% cuatros
    const b: ScoreCounts = [0, 0, 0, 2, 2]; // 18/4 igual en todo
    const c: ScoreCounts = [0, 0, 1, 0, 1]; // 8/2
    const r = rankPhotos([p('FOTO-001', a), p('FOTO-002', b), p('FOTO-003', c), p('FOTO-004', [1, 0, 0, 0, 0])]);
    expect(r.status).toBe('tiebreak_required');
    if (r.status !== 'tiebreak_required') return;
    expect(r.groups).toEqual([['foto-001', 'foto-002']]);
  });

  it('no exige desempate para empates fuera del TOP 4 premiado', () => {
    const r = rankPhotos([
      p('FOTO-001', [0, 0, 0, 0, 3]),
      p('FOTO-002', [0, 0, 0, 3, 0]),
      p('FOTO-003', [0, 0, 3, 0, 0]),
      p('FOTO-004', [0, 3, 0, 0, 0]),
      p('FOTO-005', [3, 0, 0, 0, 0]),
      p('FOTO-006', [3, 0, 0, 0, 0]),
    ]);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rows.slice(4).map((x) => x.position)).toEqual([5, 5]);
    expect(r.rows[4]!.criterion).toBe('empate');
  });

  it('un empate por el 4º lugar sí exige ronda de desempate', () => {
    const r = rankPhotos([
      p('FOTO-001', [0, 0, 0, 0, 3]),
      p('FOTO-002', [0, 0, 0, 3, 0]),
      p('FOTO-003', [0, 0, 3, 0, 0]),
      p('FOTO-004', [0, 3, 0, 0, 0]),
      p('FOTO-005', [0, 3, 0, 0, 0]),
    ]);
    expect(PRIZED_PLACES).toBe(4);
    expect(r.status).toBe('tiebreak_required');
    if (r.status !== 'tiebreak_required') return;
    expect(r.groups).toEqual([['foto-004', 'foto-005']]);
  });

  it('usa la ronda de desempate y, si persiste, el sorteo registrado', () => {
    const photos = [p('FOTO-001', [0, 0, 0, 0, 4]), p('FOTO-002', [0, 0, 0, 0, 4]), p('FOTO-003', [0, 0, 0, 0, 4]), p('FOTO-004', [0, 0, 4, 0, 0])];
    const ids = ['foto-001', 'foto-002', 'foto-003'];
    const tbCounts = { 'foto-001': [0, 0, 0, 1, 1], 'foto-002': [0, 0, 0, 1, 1], 'foto-003': [0, 0, 2, 0, 0] } as const;
    const needDraw = rankPhotos(photos, [{ photoIds: ids, counts: tbCounts, draws: [] }]);
    expect(needDraw.status).toBe('draw_required');
    if (needDraw.status !== 'draw_required') return;
    expect(needDraw.groups).toEqual([['foto-001', 'foto-002']]);

    const done = rankPhotos(photos, [
      { photoIds: ids, counts: tbCounts, draws: [{ photos: ['foto-001', 'foto-002'], order: ['foto-002', 'foto-001'] }] },
    ]);
    expect(done.status).toBe('ok');
    if (done.status !== 'ok') return;
    expect(done.rows.map((x) => [x.publicCode, x.position, x.criterion])).toEqual([
      ['FOTO-002', 1, 'sorteo'],
      ['FOTO-001', 2, 'sorteo'],
      ['FOTO-003', 3, 'ronda_desempate'],
      ['FOTO-004', 4, 'promedio'],
    ]);
  });

  it('las fotografías sin votos nunca superan a las que tienen votos', () => {
    const r = rankPhotos([p('FOTO-001', [0, 0, 0, 0, 0]), p('FOTO-002', [1, 0, 0, 0, 0])]);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rows[0]!.publicCode).toBe('FOTO-002');
  });

  it('no requiere desempate cuando todas las fotografías carecen de votos', () => {
    const r = rankPhotos([p('FOTO-001', [0, 0, 0, 0, 0]), p('FOTO-002', [0, 0, 0, 0, 0])]);
    expect(r.status).toBe('ok');
  });
});
