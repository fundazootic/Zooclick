import { useEffect, useState } from 'react';
import { startPoller } from '@/lib/poller';
import { publicApi } from '@/services/publicApi';
import type { RoundProgress } from '@/types/domain';

/** Conteos agregados (sin puntuaciones). Solo lo consultan el proyector y el panel, no los celulares. */
export function useRoundProgress(eventCode: string | undefined, active: boolean, intervalMs = 1500) {
  const [progress, setProgress] = useState<RoundProgress | null>(null);
  useEffect(() => {
    if (!eventCode) return;
    let cancelled = false;
    // Sin solaparse: si el servidor tarda, no se acumulan peticiones.
    const poller = startPoller(
      async () => {
        const p = await publicApi.progress(eventCode);
        if (!cancelled) setProgress(p);
      },
      { intervalMs: active ? intervalMs : 5000, maxDelayMs: 10_000 },
    );
    return () => {
      cancelled = true;
      poller.stop();
    };
  }, [eventCode, active, intervalMs]);
  return progress;
}
