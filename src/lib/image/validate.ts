/** Validación real del contenido por firma binaria ("magic bytes"), no por extensión ni MIME declarado. */
export type DetectedImage = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'image/heif';

export const MAX_INPUT_BYTES = 30 * 1024 * 1024; // 30 MB (fotos de cámaras modernas)
export const MIN_DIMENSION = 200;

export function detectImageType(bytes: Uint8Array): DetectedImage | null {
  const b = bytes;
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a) return 'image/png';
  const ascii = (from: number, len: number) => String.fromCharCode(...b.slice(from, from + len));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4);
    if (['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx'].includes(brand)) return 'image/heic';
    if (['mif1', 'msf1', 'heif'].includes(brand)) return 'image/heif';
  }
  return null;
}

export interface ValidationResult {
  ok: boolean;
  type?: DetectedImage;
  error?: string;
}

export async function validateImageFile(file: File): Promise<ValidationResult> {
  if (file.size === 0) return { ok: false, error: 'El archivo está vacío.' };
  if (file.size > MAX_INPUT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 30 MB.' };
  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const type = detectImageType(head);
  if (!type) return { ok: false, error: 'Formato no permitido. Use JPG, PNG, WEBP o HEIC.' };
  return { ok: true, type };
}
