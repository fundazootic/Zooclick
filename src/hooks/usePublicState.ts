import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { startPoller } from '@/lib/poller';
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
 *  3. Consulta periódica de respaldo: cada 2-3 s si Realtime falla, cada 12 s si está activo
 *     (nunca dos consultas a la vez; si el servidor falla, espera cada vez más).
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

  /** Consulta el estado; lanza el error para que el sondeo espere más si el servidor falla. */
  const load = useCallback(async () => {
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
    } catch (err) {
      setSync('offline');
      throw err;
    }
  }, [eventCode, apply]);

  const refresh = useCallback(() => load().catch(() => undefined), [load]);

  // Realtime
  useEffect(() => {
    if (!eventCode) return;
    let channel: RealtimeChannel | null = null;
    channel = supabase
      .channel(`public-state-${eventCode}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_public_state', filter: `event_code=eq.${eventCode}` }, (payload) => {
        if (offlineRef.current) return;
        if (payload.eventType === 'DELETE') {
          setNotFound(true);
          return;
        }
        apply(payload.new as PublicState);
        setLastOkAt(Date.now());
      })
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

  // Consulta periódica de respaldo (sin solaparse y con espera creciente si el servidor falla).
  const fallbackMs = opts.driveTicks ? 2_000 : 3_000;
  useEffect(() => {
    if (!eventCode) return;
    const poller = startPoller(load, {
      intervalMs: () => (realtimeOk.current && !offlineRef.current ? 12_000 : fallbackMs),
      jitter: 0.25,
      maxDelayMs: 15_000,
    });
    const onWake = () => {
      if (document.visibilityState === 'visible') poller.now();
    };
    window.addEventListener('online', onWake);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      poller.stop();
      window.removeEventListener('online', onWake);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [eventCode, load, fallbackMs]);

  // Motor de tiempo (proyector / panel): solicita al servidor avanzar las fases vencidas.
  const ticking = !!opts.driveTicks && !!state && ['COUNTDOWN', 'VOTING', 'TRANSITION'].includes(state.status);
  useEffect(() => {
    if (!ticking || !eventCode) return;
    const poller = startPoller(
      async () => {
        if (offlineRef.current) return;
        apply(await publicApi.tick(eventCode));
      },
      { intervalMs: 1_000, maxDelayMs: 5_000, immediate: false },
    );
    return () => poller.stop();
  }, [ticking, eventCode, apply]);

  return { state, notFound, sync, lastOkAt, refresh };
}
