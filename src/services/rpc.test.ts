import { afterEach, describe, expect, it, vi } from 'vitest';

// Simula una petición que nunca responde, salvo que se cancele con la señal.
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (fn: string) => ({
      abortSignal: (signal: AbortSignal) =>
        fn === 'ok'
          ? Promise.resolve({ data: 42, error: null })
          : new Promise((resolve) => {
              signal.addEventListener('abort', () => resolve({ data: null, error: { message: 'AbortError: The operation was aborted' } }));
            }),
    }),
  },
}));

const { callRpc } = await import('./rpc');

afterEach(() => {
  vi.useRealTimers();
});

describe('callRpc', () => {
  it('devuelve los datos cuando el servidor responde', async () => {
    await expect(callRpc<number>('ok')).resolves.toBe(42);
  });

  it('una petición colgada termina como error de red (no se queda cargando)', async () => {
    vi.useFakeTimers();
    const p = callRpc('colgada', {}, 5_000);
    const check = expect(p).rejects.toMatchObject({ code: 'NETWORK' });
    await vi.advanceTimersByTimeAsync(5_000);
    await check;
  });
});
