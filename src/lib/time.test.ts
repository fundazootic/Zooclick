import { describe, expect, it } from 'vitest';
import { estimateOffset, formatSeconds, remainingMs } from './time';

describe('reloj del servidor', () => {
  it('estima el desfase con el punto medio', () => {
    expect(estimateOffset(1000, 1200, 6100)).toBe(5000);
  });
  it('calcula el tiempo restante usando la hora del servidor, no la local', () => {
    const ends = new Date(20_000).toISOString();
    // Reloj local atrasado 5 s respecto al servidor.
    expect(remainingMs(ends, 5000, 10_000)).toBe(5000);
    expect(remainingMs(ends, 0, 30_000)).toBe(0);
    expect(remainingMs(null, 0)).toBeNull();
  });
  it('formatea segundos hacia arriba', () => {
    expect(formatSeconds(12_001)).toBe('13');
    expect(formatSeconds(12_000)).toBe('12');
    expect(formatSeconds(0)).toBe('0');
  });
});
