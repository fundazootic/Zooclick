import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextDelay, startPoller } from './poller';

afterEach(() => {
  vi.useRealTimers();
});

describe('startPoller', () => {
  it('nunca lanza una consulta mientras la anterior sigue en curso', async () => {
    vi.useFakeTimers();
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;
    // El servidor tarda 5 s en responder y se consulta "cada segundo".
    const poller = startPoller(
      async () => {
        calls++;
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5_000));
        inFlight--;
      },
      { intervalMs: 1_000 },
    );
    await vi.advanceTimersByTimeAsync(30_000);
    poller.stop();
    expect(maxInFlight).toBe(1);
    expect(calls).toBeLessThanOrEqual(6); // con setInterval habrían sido 30 peticiones acumuladas
  });

  it('espera cada vez más si el servidor falla y vuelve al ritmo normal al recuperarse', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    let failing = true;
    const poller = startPoller(
      async () => {
        times.push(Date.now());
        if (failing) throw new Error('caído');
      },
      { intervalMs: 1_000, maxDelayMs: 8_000 },
    );
    await vi.advanceTimersByTimeAsync(40_000);
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    expect(gaps.slice(0, 4)).toEqual([2_000, 4_000, 8_000, 8_000]);
    failing = false;
    const before = times.length;
    await vi.advanceTimersByTimeAsync(20_000);
    poller.stop();
    expect(times.length - before).toBeGreaterThanOrEqual(10);
  });

  it('stop() detiene las consultas', async () => {
    vi.useFakeTimers();
    const task = vi.fn(async () => undefined);
    const poller = startPoller(task, { intervalMs: 1_000 });
    await vi.advanceTimersByTimeAsync(3_500);
    poller.stop();
    const n = task.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(task.mock.calls.length).toBe(n);
  });

  it('el desfase aleatorio reparte las consultas', () => {
    expect(nextDelay(10_000, 0, 15_000, 0.2, 0)).toBe(8_000);
    expect(nextDelay(10_000, 0, 15_000, 0.2, 1)).toBe(12_000);
    expect(nextDelay(10_000, 0, 15_000, 0.2, 0.5)).toBe(10_000);
  });
});
