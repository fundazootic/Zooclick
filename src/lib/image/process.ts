/**
 * Procesamiento de fotografías en el navegador del administrador:
 *  - Validación por firma binaria y hash SHA-256 del archivo original (duplicados).
 *  - Conversión HEIC → JPEG cuando el navegador no lo decodifica de forma nativa.
 *  - Corrección de orientación EXIF (imageOrientation: 'from-image').
 *  - Re-codificación en canvas: elimina TODOS los metadatos (EXIF, GPS, etc.)
 *    y neutraliza contenido malicioso embebido.
 *  - Tres versiones sin recorte ni deformación: miniatura, celular (~150-250 KB) y alta resolución.
 */
import { validateImageFile, type DetectedImage } from './validate';

export interface ProcessedVariant {
  blob: Blob;
  width: number;
  height: number;
  mime: 'image/webp' | 'image/jpeg';
}

export interface ProcessedPhoto {
  sha256: string;
  originalType: DetectedImage;
  width: number;
  height: number;
  thumb: ProcessedVariant;
  mobile: ProcessedVariant;
  hd: ProcessedVariant;
}

export const MOBILE_MAX_EDGE = 1280;
export const HD_MAX_EDGE = 2560;
export const THUMB_MAX_EDGE = 420;
export const MOBILE_TARGET_BYTES = 250 * 1024;

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Dimensiones escaladas manteniendo la proporción (nunca recorta). */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(file: Blob, type: DetectedImage): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (err) {
    if (type !== 'image/heic' && type !== 'image/heif') throw err;
    // Safari decodifica HEIC de forma nativa; en otros navegadores usamos heic2any (carga diferida).
    const { default: heic2any } = await import('heic2any');
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
    const jpeg = Array.isArray(converted) ? converted[0]! : converted;
    return createImageBitmap(jpeg, { imageOrientation: 'from-image' });
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo codificar la imagen'))), mime, quality),
  );
}

async function encodeVariant(
  bitmap: ImageBitmap,
  maxEdge: number,
  qualities: number[],
  targetBytes?: number,
): Promise<ProcessedVariant> {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas no disponible');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  let last: Blob | null = null;
  for (const q of qualities) {
    let blob = await canvasToBlob(canvas, 'image/webp', q);
    // Safari antiguo no codifica WEBP en canvas y devuelve PNG: usar JPEG.
    if (blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', q);
    last = blob;
    if (!targetBytes || blob.size <= targetBytes) break;
  }
  canvas.width = 0;
  canvas.height = 0;
  return { blob: last!, width, height, mime: last!.type === 'image/webp' ? 'image/webp' : 'image/jpeg' };
}

export async function processPhoto(file: File): Promise<ProcessedPhoto> {
  const validation = await validateImageFile(file);
  if (!validation.ok || !validation.type) throw new Error(validation.error ?? 'Archivo no válido');
  const buffer = await file.arrayBuffer();
  const sha256 = await sha256Hex(buffer);
  const bitmap = await decode(file, validation.type);
  try {
    if (Math.min(bitmap.width, bitmap.height) < 200) throw new Error('La imagen es demasiado pequeña (mínimo 200 px).');
    const thumb = await encodeVariant(bitmap, THUMB_MAX_EDGE, [0.7]);
    const mobile = await encodeVariant(bitmap, MOBILE_MAX_EDGE, [0.8, 0.72, 0.64, 0.56, 0.48], MOBILE_TARGET_BYTES);
    const hd = await encodeVariant(bitmap, HD_MAX_EDGE, [0.88, 0.8, 0.72], 2.5 * 1024 * 1024);
    return { sha256, originalType: validation.type, width: bitmap.width, height: bitmap.height, thumb, mobile, hd };
  } finally {
    bitmap.close();
  }
}
