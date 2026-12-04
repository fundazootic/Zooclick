/**
 * Sincronización con el reloj oficial del servidor.
 * offset = horaServidor - horaLocal, estimado con el punto medio del viaje de ida y vuelta.
 */
export function estimateOffset(localBefore: number, localAfter: number, serverTimeMs: number): number {
  const midpoint = (localBefore + localAfter) / 2;
  return serverTimeMs - midpoint;
}

/** Milisegundos restantes según el reloj del servidor. */
export function remainingMs(phaseEndsAt: string | null | undefined, offsetMs: number, nowLocal = Date.now()): number | null {
  if (!phaseEndsAt) return null;
  return Math.max(0, new Date(phaseEndsAt).getTime() - (nowLocal + offsetMs));
}

export function formatSeconds(ms: number | null): string {
  if (ms === null) return '—';
  return String(Math.ceil(ms / 1000));
}
