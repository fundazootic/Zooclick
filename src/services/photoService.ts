import { supabase } from '@/lib/supabase';
import { toAppError } from '@/lib/errors';
import { processPhoto, type ProcessedPhoto, type ProcessedVariant } from '@/lib/image/process';
import type { PhotoRow } from '@/types/domain';

/** Nombre aleatorio (no revela el nombre original del archivo ni del niño). */
function randomId(): string {
  return crypto.randomUUID();
}

function ext(v: ProcessedVariant) {
  return v.mime === 'image/webp' ? 'webp' : 'jpg';
}

async function uploadVariant(path: string, v: ProcessedVariant) {
  const { error } = await supabase.storage.from('photos').upload(path, v.blob, {
    contentType: v.mime,
    cacheControl: '3600',
    upsert: false,
  });
  if (error) throw toAppError(error);
}

async function uploadAll(eventId: string, p: ProcessedPhoto) {
  const folder = `events/${eventId}/${randomId()}`;
  const paths = {
    thumb: `${folder}/thumb.${ext(p.thumb)}`,
    mobile: `${folder}/mobile.${ext(p.mobile)}`,
    hd: `${folder}/hd.${ext(p.hd)}`,
  };
  await Promise.all([uploadVariant(paths.thumb, p.thumb), uploadVariant(paths.mobile, p.mobile), uploadVariant(paths.hd, p.hd)]);
  return paths;
}

export async function removeStorage(paths: string[]) {
  if (!paths.length) return;
  for (let i = 0; i < paths.length; i += 100) {
    await supabase.storage.from('photos').remove(paths.slice(i, i + 100));
  }
}

/** Elimina el logotipo institucional del bucket público. */
export async function removeLogo(path: string | null) {
  if (path) await supabase.storage.from('branding').remove([path]);
}

export type UploadOutcome =
  | { status: 'uploaded'; photo: PhotoRow }
  | { status: 'duplicate'; existing: PhotoRow }
  | { status: 'error'; message: string };

/** Procesa y carga una fotografía nueva. */
export async function uploadPhoto(eventId: string, file: File, participantId: string | null): Promise<UploadOutcome> {
  let processed: ProcessedPhoto;
  try {
    processed = await processPhoto(file);
  } catch (e) {
    return { status: 'error', message: (e as Error).message };
  }
  const { data: dup } = await supabase.from('photos').select('*').eq('event_id', eventId).eq('sha256', processed.sha256).maybeSingle();
  if (dup) return { status: 'duplicate', existing: dup as PhotoRow };

  let paths: { thumb: string; mobile: string; hd: string } | null = null;
  try {
    paths = await uploadAll(eventId, processed);
    const { data, error } = await supabase
      .from('photos')
      .insert({
        event_id: eventId,
        participant_id: participantId,
        thumb_path: paths.thumb,
        mobile_path: paths.mobile,
        hd_path: paths.hd,
        sha256: processed.sha256,
        original_mime: processed.originalType,
        width: processed.width,
        height: processed.height,
        bytes_mobile: processed.mobile.blob.size,
        bytes_hd: processed.hd.blob.size,
      })
      .select()
      .single();
    if (error) throw toAppError(error);
    return { status: 'uploaded', photo: data as PhotoRow };
  } catch (e) {
    if (paths) await removeStorage([paths.thumb, paths.mobile, paths.hd]).catch(() => undefined);
    return { status: 'error', message: toAppError(e).message };
  }
}

/** Reemplaza la imagen de una fotografía existente (antes del inicio del concurso). */
export async function replacePhoto(eventId: string, photo: PhotoRow, file: File): Promise<UploadOutcome> {
  let processed: ProcessedPhoto;
  try {
    processed = await processPhoto(file);
  } catch (e) {
    return { status: 'error', message: (e as Error).message };
  }
  const { data: dup } = await supabase.from('photos').select('*').eq('event_id', eventId).eq('sha256', processed.sha256).maybeSingle();
  if (dup && dup.id !== photo.id) return { status: 'duplicate', existing: dup as PhotoRow };
  const paths = await uploadAll(eventId, processed);
  const { data, error } = await supabase
    .from('photos')
    .update({
      thumb_path: paths.thumb,
      mobile_path: paths.mobile,
      hd_path: paths.hd,
      sha256: processed.sha256,
      original_mime: processed.originalType,
      width: processed.width,
      height: processed.height,
      bytes_mobile: processed.mobile.blob.size,
      bytes_hd: processed.hd.blob.size,
    })
    .eq('id', photo.id)
    .select()
    .single();
  if (error) {
    await removeStorage([paths.thumb, paths.mobile, paths.hd]).catch(() => undefined);
    return { status: 'error', message: toAppError(error).message };
  }
  await removeStorage([photo.thumb_path, photo.mobile_path, photo.hd_path]).catch(() => undefined);
  return { status: 'uploaded', photo: data as PhotoRow };
}

export async function deletePhoto(photo: PhotoRow) {
  const { error } = await supabase.from('photos').delete().eq('id', photo.id);
  if (error) throw toAppError(error);
  await removeStorage([photo.thumb_path, photo.mobile_path, photo.hd_path]);
}

export async function uploadLogo(eventId: string, file: File): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isPng = head[0] === 0x89 && head[1] === 0x50;
  const isJpg = head[0] === 0xff && head[1] === 0xd8;
  const isWebp = String.fromCharCode(...head.slice(8, 12)) === 'WEBP';
  if (!isPng && !isJpg && !isWebp) throw new Error('El logotipo debe ser PNG, JPG o WEBP.');
  if (file.size > 2 * 1024 * 1024) throw new Error('El logotipo no debe superar 2 MB.');
  const mime = isPng ? 'image/png' : isJpg ? 'image/jpeg' : 'image/webp';
  const path = `events/${eventId}/logo-${randomId()}.${isPng ? 'png' : isJpg ? 'jpg' : 'webp'}`;
  const { error } = await supabase.storage.from('branding').upload(path, file, { contentType: mime, upsert: false });
  if (error) throw toAppError(error);
  return path;
}

/** Asocia automáticamente por nombre de archivo que contenga el código interno (p. ej. "P012.jpg"). */
export function matchParticipantByFilename(
  filename: string,
  participants: { id: string; internal_code: string }[],
): string | null {
  const base = filename.replace(/\.[^.]+$/, '').toUpperCase();
  const exact = participants.find((p) => p.internal_code.toUpperCase() === base);
  if (exact) return exact.id;
  const tokens = base.split(/[^A-Z0-9_-]+/).filter(Boolean);
  const hit = participants.find((p) => tokens.includes(p.internal_code.toUpperCase()));
  return hit?.id ?? null;
}
