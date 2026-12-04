import { useEffect, useState } from 'react';

const CURRENT = import.meta.env.VITE_BUILD_ID as string | undefined;

/**
 * Detecta si se publicó una versión nueva de la app (compara el identificador de esta
 * compilación con /version.json). Revisa cada minuto y al volver a la pestaña.
 */
export function useNewVersion(intervalMs = 60_000): boolean {
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    if (!CURRENT || outdated) return;
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { build?: string };
        if (alive && data.build && data.build !== CURRENT) setOutdated(true);
      } catch {
        /* sin red: se reintenta */
      }
    };
    void check();
    const id = window.setInterval(check, intervalMs);
    const onVisible = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs, outdated]);
  return outdated;
}
