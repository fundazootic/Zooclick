import { supabase } from '@/lib/supabase';
import { AppError, toAppError } from '@/lib/errors';

/** Invoca una función RPC y normaliza los errores. */
export async function callRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  let res;
  try {
    res = await supabase.rpc(fn, args);
  } catch (err) {
    throw toAppError(err);
  }
  if (res.error) throw toAppError(res.error);
  return res.data as T;
}

/** Para funciones que devuelven {ok:false,error} en lugar de lanzar excepción. */
export function unwrapResult<T extends { ok: boolean; error?: string }>(r: T): Exclude<T, { ok: false }> {
  if (!r || !r.ok) throw new AppError(r?.error ?? 'UNKNOWN');
  return r as Exclude<T, { ok: false }>;
}
