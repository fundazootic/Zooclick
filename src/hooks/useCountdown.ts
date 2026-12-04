import { useEffect, useState } from 'react';
import { remainingMs } from '@/lib/time';
import { getOffset } from './useServerClock';

/** Milisegundos restantes hasta `endsAt` según el reloj oficial del servidor. */
export function useCountdown(endsAt: string | null | undefined, pausedRemaining?: number | null, intervalMs = 200) {
  const [ms, setMs] = useState<number | null>(() =>
    endsAt ? remainingMs(endsAt, getOffset()) : (pausedRemaining ?? null),
  );
  useEffect(() => {
    if (!endsAt) {
      setMs(pausedRemaining ?? null);
      return;
    }
    const update = () => setMs(remainingMs(endsAt, getOffset()));
    update();
    const id = window.setInterval(update, intervalMs);
    return () => window.clearInterval(id);
  }, [endsAt, pausedRemaining, intervalMs]);
  return ms;
}
