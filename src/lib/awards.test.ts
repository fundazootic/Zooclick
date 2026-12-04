import { describe, expect, it } from 'vitest';
import { nextAwardLabel } from './awards';

describe('botón de la ceremonia TOP 4', () => {
  it('recorre 4º → 3º → 2º → 1º → podio', () => {
    expect([0, 1, 2, 3, 4].map((s) => nextAwardLabel(s, [1, 2, 3, 4]))).toEqual([
      'Revelar cuarto lugar',
      'Revelar tercer lugar',
      'Revelar segundo lugar',
      'Revelar primer lugar',
      'Mostrar podio final',
    ]);
  });

  it('con resultados de solo 3 premiados empieza por el tercer lugar', () => {
    expect(nextAwardLabel(0, [1, 2, 3])).toBe('Revelar tercer lugar');
  });

  it('sin información (operador) usa la secuencia completa', () => {
    expect(nextAwardLabel(0, null)).toBe('Revelar cuarto lugar');
    expect(nextAwardLabel(4, null)).toBe('Mostrar podio final');
  });
});
