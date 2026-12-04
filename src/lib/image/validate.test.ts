import { describe, expect, it } from 'vitest';
import { detectImageType } from './validate';

const bytes = (...xs: (number | string)[]) => {
  const out: number[] = [];
  for (const x of xs) {
    if (typeof x === 'string') for (const c of x) out.push(c.charCodeAt(0));
    else out.push(x);
  }
  while (out.length < 16) out.push(0);
  return new Uint8Array(out);
};

describe('detección de formato por firma binaria', () => {
  it('reconoce JPEG, PNG, WEBP y HEIC', () => {
    expect(detectImageType(bytes(0xff, 0xd8, 0xff, 0xe1))).toBe('image/jpeg');
    expect(detectImageType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(detectImageType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('image/webp');
    expect(detectImageType(bytes(0, 0, 0, 0x18, 'ftypheic'))).toBe('image/heic');
    expect(detectImageType(bytes(0, 0, 0, 0x18, 'ftypmif1'))).toBe('image/heif');
  });
  it('rechaza archivos disfrazados', () => {
    expect(detectImageType(bytes('<svg xmlns='))).toBeNull();
    expect(detectImageType(bytes('GIF89a'))).toBeNull();
    expect(detectImageType(bytes('%PDF-1.7'))).toBeNull();
    expect(detectImageType(bytes(0x4d, 0x5a))).toBeNull(); // ejecutable
  });
});
