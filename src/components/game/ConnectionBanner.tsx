import { AnimatePresence, motion } from 'motion/react';
import { Wifi, WifiOff, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SyncStatus } from '@/hooks/usePublicState';

/** Mensajes claros de conectividad. */
export function ConnectionBanner({ sync, online }: { sync: SyncStatus; online: boolean }) {
  const offline = !online || sync === 'offline';
  const wasOffline = useRef(false);
  const [backOnline, setBackOnline] = useState(false);
  useEffect(() => {
    if (offline) wasOffline.current = true;
    else if (wasOffline.current) {
      wasOffline.current = false;
      setBackOnline(true);
      const id = window.setTimeout(() => setBackOnline(false), 3000);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [offline]);

  return (
    <AnimatePresence>
      {(offline || backOnline) && (
        <motion.div
          initial={{ y: -60, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -60, opacity: 0 }}
          role="status"
          className={`fixed inset-x-0 top-0 z-40 flex items-center justify-center gap-2 px-4 py-2 text-center font-bold shadow-soft ${
            offline ? 'bg-mango-600 text-white' : 'bg-emerald-500 text-jungle-950'
          }`}
        >
          {offline ? (
            <>
              {!online ? <WifiOff className="size-5" /> : <RefreshCw className="size-5 animate-spin" />}
              {!online ? 'Tu conexión se ha interrumpido. Estamos reconectando…' : 'Estamos reconectando…'}
            </>
          ) : (
            <>
              <Wifi className="size-5" /> ¡Ya estás conectado nuevamente!
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SyncDot({ sync }: { sync: SyncStatus }) {
  const map: Record<SyncStatus, [string, string]> = {
    live: ['bg-emerald-400', 'En vivo'],
    polling: ['bg-tropical-400', 'Sincronizando'],
    connecting: ['bg-tropical-400', 'Conectando'],
    offline: ['bg-mango-500', 'Sin conexión'],
  };
  const [color, label] = map[sync];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold">
      <span className={`size-2.5 rounded-full ${color} ${sync === 'live' ? 'animate-pulse-soft' : ''}`} />
      {label}
    </span>
  );
}
