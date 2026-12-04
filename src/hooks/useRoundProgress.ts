import { useEffect, useState } from 'react';
import { publicApi } from '@/services/publicApi';
import type { RoundProgress } from '@/types/domain';

/** Conteos agregados (sin puntuaciones). Solo lo consultan el proyector y el panel, no los celulares. */
export function useRoundProgress(eventCode: string | undefined, active: boolean, intervalMs = 1500) {
  const [progress, setProgress] = useState<RoundProgress | null>(null);
  useEffect(() => {
    if (!eventCode) return;
    let cancelled = false;
    const load = async () => {
      try {
        const p = await publicApi.progress(eventCode);
        if (!cancelled) setProgress(p);
      } catch {
        /* ignorar */
      }
    };
    void load();
    const id = window.setInterval(load, active ? intervalMs : 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [eventCode, active, intervalMs]);
  return progress;
}
