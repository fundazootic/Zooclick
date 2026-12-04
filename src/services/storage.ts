import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';

/**
 * URLs firmadas temporales para fotografías privadas. El servidor solo firma
 * la foto que está autorizada en ese momento (política RLS de storage).
 */
const cache = new Map<string, { url: string; expires: number }>();
const TTL_SECONDS = 600;

export async function signedPhotoUrl(path: string): Promise<string | null> {
  const hit = cache.get(path);
  if (hit && hit.expires > Date.now() + 30_000) return hit.url;
  const { data, error } = await supabase.storage.from('photos').createSignedUrl(path, TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  cache.set(path, { url: data.signedUrl, expires: Date.now() + TTL_SECONDS * 1000 });
  return data.signedUrl;
}

export async function signedPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  const missing = paths.filter((p) => {
    const hit = cache.get(p);
    return !hit || hit.expires <= Date.now() + 30_000;
  });
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    const { data } = await supabase.storage.from('photos').createSignedUrls(chunk, TTL_SECONDS);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) cache.set(item.path, { url: item.signedUrl, expires: Date.now() + TTL_SECONDS * 1000 });
    }
  }
  const out: Record<string, string> = {};
  for (const p of paths) {
    const hit = cache.get(p);
    if (hit) out[p] = hit.url;
  }
  return out;
}

export function brandingUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `${env.supabaseUrl}/storage/v1/object/public/branding/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** Precarga una imagen en la caché del navegador. */
export function preloadImage(url: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = url;
  });
}
