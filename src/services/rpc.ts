import { supabase } from '@/lib/supabase';
import { AppError, toAppError } from '@/lib/errors';

/**
 * Tiempo máximo de espera de una llamada RPC. En celulares es común que una
 * petición quede colgada (cambio de Wi-Fi a datos, pantalla bloqueada): sin
 * límite, la pantalla se queda "cargando" para siempre y los ciclos de
 * consulta (estado público, latido, voto) dejan de repetirse.
 */
export const RPC_TIMEOUT_MS = 12_000;

/** Invoca una función RPC y normaliza los errores. */
export async function callRpc<T>(fn: string, args: Record<string, unknown> = {}, timeoutMs = RPC_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await supabase.rpc(fn, args).abortSignal(ctrl.signal);
  } catch (err) {
    throw ctrl.signal.aborted ? new AppError('NETWORK') : toAppError(err);
  } finally {
    clearTimeout(timer);
  }
  if (res.error) throw ctrl.signal.aborted ? new AppError('NETWORK') : toAppError(res.error);
  return res.data as T;
}

/** Para funciones que devuelven {ok:false,error} en lugar de lanzar excepción. */
export function unwrapResult<T extends { ok: boolean; error?: string }>(r: T): Exclude<T, { ok: false }> {
  if (!r || !r.ok) throw new AppError(r?.error ?? 'UNKNOWN');
  return r as Exclude<T, { ok: false }>;
}
