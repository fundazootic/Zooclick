import { describe, expect, it } from 'vitest';
import { isValidAccessCodeFormat, isValidEventCode, normalizeAccessCode, normalizeEventCode } from './codes';

describe('códigos', () => {
  it('normaliza códigos de acceso escritos de distintas formas', () => {
    expect(normalizeAccessCode('zoo-k7m4p9')).toBe('ZOO-K7M4P9');
    expect(normalizeAccessCode('ZOO K7M 4P9')).toBe('ZOO-K7M4P9');
    expect(normalizeAccessCode('k7m4p9')).toBe('ZOO-K7M4P9');
    expect(normalizeAccessCode('zook7m4p9')).toBe('ZOO-K7M4P9');
    expect(normalizeAccessCode('abc')).toBeNull();
    expect(normalizeAccessCode('ZOO-K7M4P9X')).toBeNull();
  });
  it('valida formatos', () => {
    expect(isValidAccessCodeFormat('ZOO-R8T2X6')).toBe(true);
    expect(isValidAccessCodeFormat('ZOO-R8T2X0')).toBe(false); // 0 no está en el alfabeto
    expect(isValidEventCode(normalizeEventCode('ab-c0d1'))).toBe(false);
    expect(isValidEventCode(normalizeEventCode('kq7m2x'))).toBe(true);
  });
});
