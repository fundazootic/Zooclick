/**
 * Consulta periódica segura para eventos en vivo.
 *
 * - Nunca hay dos consultas a la vez: la siguiente se programa cuando termina la anterior
 *   (con `setInterval`, si el servidor se pone lento, las peticiones se acumulan, lo cargan
 *   aún más y todo termina congelado).
 * - Si la consulta falla, espera cada vez más (hasta `maxDelayMs`) para no saturar un
 *   servidor que está en problemas, y vuelve al ritmo normal en cuanto responde.
 * - Un pequeño desfase aleatorio evita que decenas de celulares consulten en el mismo instante.
 */
export interface PollerOptions {
  intervalMs: number | (() => number);
  maxDelayMs?: number;
  jitter?: number; // fracción del intervalo, p. ej. 0.2 = ±20 %
  immediate?: boolean;
}

export interface Poller {
  stop: () => void;
  /** Ejecuta ya (si no hay una consulta en curso) y reprograma la siguiente. */
  now: () => void;
}

export function nextDelay(base: number, failures: number, maxDelayMs: number, jitter: number, rand: number = Math.random()): number {
  const backoff = failures > 0 ? Math.min(maxDelayMs, base * 2 ** Math.min(failures, 6)) : base;
  const spread = backoff * jitter * (rand * 2 - 1);
  return Math.max(250, Math.round(backoff + spread));
}

export function startPoller(task: () => Promise<unknown>, opts: PollerOptions): Poller {
  const maxDelay = opts.maxDelayMs ?? 15_000;
  const jitter = opts.jitter ?? 0;
  let stopped = false;
  let running = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const base = () => (typeof opts.intervalMs === 'function' ? opts.intervalMs() : opts.intervalMs);

  const schedule = () => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(run, nextDelay(base(), failures, maxDelay, jitter));
  };

  const run = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await task();
      failures = 0;
    } catch {
      failures++;
    } finally {
      running = false;
      schedule();
    }
  };

  if (opts.immediate !== false) void run();
  else schedule();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
    now: () => {
      if (stopped || running) return;
      clearTimeout(timer);
      void run();
    },
  };
}
