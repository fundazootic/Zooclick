import { describe, expect, it } from 'vitest';
import { fitWithin, sha256Hex } from './process';

describe('procesamiento de imágenes', () => {
  it('escala sin deformar ni recortar', () => {
    expect(fitWithin(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
    expect(fitWithin(3024, 4032, 1280)).toEqual({ width: 960, height: 1280 });
    expect(fitWithin(800, 600, 1280)).toEqual({ width: 800, height: 600 }); // no amplía
  });
  it('calcula SHA-256 para detectar duplicados', async () => {
    const enc = new TextEncoder().encode('zooclick');
    const h = await sha256Hex(enc.buffer as ArrayBuffer);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(await sha256Hex(new TextEncoder().encode('zooclick').buffer as ArrayBuffer));
  });
});
