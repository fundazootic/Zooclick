import { useEffect, useSyncExternalStore } from 'react';
import { estimateOffset } from '@/lib/time';
import { publicApi } from '@/services/publicApi';

/** Desfase global con el reloj del servidor (compartido por toda la app). */
let offset = 0;
let synced = false;
const listeners = new Set<() => void>();

export async function syncServerClock(samples = 3): Promise<number> {
  const results: { rtt: number; off: number }[] = [];
  for (let i = 0; i < samples; i++) {
    try {
      const t0 = Date.now();
      const server = await publicApi.serverTime();
      const t1 = Date.now();
      results.push({ rtt: t1 - t0, off: estimateOffset(t0, t1, new Date(server).getTime()) });
    } catch {
      /* reintento en el siguiente ciclo */
    }
  }
  if (results.length) {
    // La muestra con menor latencia es la más precisa.
    results.sort((a, b) => a.rtt - b.rtt);
    offset = results[0]!.off;
    synced = true;
    listeners.forEach((l) => l());
  }
  return offset;
}

export function serverNow(): number {
  return Date.now() + offset;
}

export function getOffset(): number {
  return offset;
}

export function useServerClock() {
  useEffect(() => {
    void syncServerClock();
    const id = window.setInterval(() => void syncServerClock(2), 60_000);
    const onVisible = () => document.visibilityState === 'visible' && void syncServerClock(2);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => (synced ? offset : 0),
  );
}
