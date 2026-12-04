import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { publicApi } from '@/services/publicApi';
import type { PublicState } from '@/types/domain';

export type SyncStatus = 'connecting' | 'live' | 'polling' | 'offline';

interface Options {
  /** Invoca tick_event cuando la fase vence (proyector y panel administrativo). */
  driveTicks?: boolean;
  /** Permite simular pérdida de conexión en modo demostración. */
  simulateOffline?: boolean;
}

/**
 * Estado oficial del evento:
 *  1. Carga inicial por RPC.
 *  2. Suscripción Realtime a `event_public_state` (sin datos privados).
 *  3. Consulta periódica de respaldo: cada 2 s si Realtime falla, cada 12 s si está activo.
 *  4. Re-sincronización al volver a la pestaña o recuperar la red.
 * Solo se aceptan versiones más nuevas (evita retrocesos por mensajes desordenados).
 */
export function usePublicState(eventCode: string | undefined, opts: Options = {}) {
  const [state, setState] = useState<PublicState | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [sync, setSync] = useState<SyncStatus>('connecting');
  const [lastOkAt, setLastOkAt] = useState<number>(Date.now());
  const versionRef = useRef(0);
  const realtimeOk = useRef(false);
  const offlineRef = useRef(Boolean(opts.simulateOffline));
  offlineRef.current = Boolean(opts.simulateOffline);

  const apply = useCallback((next: PublicState | null) => {
    if (!next) return;
    if (next.version >= versionRef.current || next.status === 'DRAFT') {
      versionRef.current = next.version;
      setState(next);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!eventCode || offlineRef.current) {
      if (offlineRef.current) setSync('offline');
      return;
    }
    try {
      const s = await publicApi.getState(eventCode);
      if (!s) {
        setNotFound(true);
        return;
      }
      setNotFound(false);
      apply(s);
      setLastOkAt(Date.now());
      setSync(realtimeOk.current ? 'live' : 'polling');
    } catch {
      setSync('offline');
    }
  }, [eventCode, apply]);

  // Realtime
  useEffect(() => {
    if (!eventCode) return;
    let channel: RealtimeChannel | null = null;
    channel = supabase
      .channel(`public-state-${eventCode}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_public_state', filter: `event_code=eq.${eventCode}` },
        (payload) => {
          if (offlineRef.current) return;
          if (payload.eventType === 'DELETE') {
            setNotFound(true);
            return;
          }
          apply(payload.new as PublicState);
          setLastOkAt(Date.now());
        },
      )
      .subscribe((status) => {
        realtimeOk.current = status === 'SUBSCRIBED';
        if (status === 'SUBSCRIBED') {
          setSync('live');
          void refresh();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setSync((s) => (s === 'offline' ? s : 'polling'));
        }
      });
    return () => {
      realtimeOk.current = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [eventCode, apply, refresh]);

  // Consulta periódica de respaldo
  useEffect(() => {
    if (!eventCode) return;
    void refresh();
    let timer: number;
    const loop = () => {
      const delay = realtimeOk.current && !offlineRef.current ? 12_000 : 2_000;
      timer = window.setTimeout(async () => {
        await refresh();
        loop();
      }, delay);
    };
    loop();
    const onWake = () => void refresh();
    window.addEventListener('online', onWake);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', onWake);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [eventCode, refresh]);

  // Motor de tiempo (proyector / panel): solicita al servidor avanzar las fases vencidas.
  useEffect(() => {
    if (!opts.driveTicks || !eventCode || !state) return;
    if (!['COUNTDOWN', 'VOTING', 'TRANSITION'].includes(state.status)) return;
    let busy = false;
    const id = window.setInterval(async () => {
      if (busy || offlineRef.current) return;
      busy = true;
      try {
        const s = await publicApi.tick(eventCode);
        apply(s);
      } catch {
        /* reintento en el siguiente intervalo */
      } finally {
        busy = false;
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [opts.driveTicks, eventCode, state?.status, state, apply]);

  return { state, notFound, sync, lastOkAt, refresh };
}
