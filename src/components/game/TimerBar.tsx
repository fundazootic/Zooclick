import { formatSeconds } from '@/lib/time';

/** Barra de progreso + número grande del tiempo restante. */
export function TimerBar({ remaining, total, big = false }: { remaining: number | null; total: number; big?: boolean }) {
  const pct = remaining === null || total <= 0 ? 0 : Math.max(0, Math.min(100, (remaining / (total * 1000)) * 100));
  const urgent = remaining !== null && remaining <= 5000;
  return (
    <div className="flex w-full items-center gap-3" aria-label={`Tiempo restante: ${formatSeconds(remaining)} segundos`}>
      <div className={`relative flex-1 overflow-hidden rounded-full bg-jungle-950/50 ${big ? 'h-6' : 'h-3'}`}>
        <div
          className={`h-full rounded-full transition-[width] duration-200 ease-linear ${urgent ? 'bg-mango-500' : 'bg-gradient-to-r from-emerald-400 to-tropical-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span
        className={`font-display font-bold tabular-nums ${big ? 'w-24 text-6xl' : 'w-10 text-2xl'} text-right ${urgent ? 'text-mango-400' : 'text-tropical-300'}`}
      >
        {formatSeconds(remaining)}
      </span>
    </div>
  );
}
