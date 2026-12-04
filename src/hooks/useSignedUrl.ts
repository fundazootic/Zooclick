import { useEffect, useState } from 'react';
import { preloadImage, signedPhotoUrl } from '@/services/storage';

/** URL firmada para una fotografía privada (solo si el servidor la autoriza en ese momento). */
export function useSignedUrl(path: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (!path) {
      setUrl(null);
      return;
    }
    setLoading(true);
    const attempt = async (n: number) => {
      const u = await signedPhotoUrl(path);
      if (cancelled) return;
      if (u) {
        await preloadImage(u);
        if (!cancelled) {
          setUrl(u);
          setLoading(false);
        }
      } else if (n < 4) {
        window.setTimeout(() => void attempt(n + 1), 700 * (n + 1));
      } else {
        setLoading(false);
      }
    };
    void attempt(0);
    return () => {
      cancelled = true;
    };
  }, [path]);
  return { url, loading };
}

/** Precarga la siguiente fotografía cuando el servidor lo permite (transición/cuenta regresiva). */
export function usePreload(path: string | null | undefined) {
  useEffect(() => {
    if (!path) return;
    void signedPhotoUrl(path).then((u) => (u ? preloadImage(u) : undefined));
  }, [path]);
}
