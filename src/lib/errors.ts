/** Traducción centralizada de códigos de error del servidor a mensajes en español. */
const MESSAGES: Record<string, string> = {
  NOT_AUTHORIZED: 'No tienes permisos para realizar esta acción.',
  INVALID_SESSION: 'Tu sesión ya no es válida. Ingresa nuevamente tu código.',
  INVALID_CODE: 'El código no es válido. Revísalo e inténtalo de nuevo.',
  CODE_ALREADY_USED: 'Este código ya fue utilizado. Si cambiaste de celular, pide ayuda a un organizador.',
  EVENT_NOT_FOUND: 'No encontramos este evento. Verifica el enlace o el código QR.',
  EVENT_FINISHED: 'Este concurso ya finalizó. ¡Gracias por participar!',
  RATE_LIMITED: 'Demasiados intentos. Espera un momento antes de volver a intentarlo.',
  ROUND_CLOSED: 'La votación de esta fotografía ya cerró.',
  ROUND_NOT_CURRENT: 'Esta fotografía ya no está en votación.',
  ROUND_NOT_FOUND: 'No encontramos la ronda actual.',
  OWN_PHOTO: 'Descansa esta ronda. ¡Pronto podrás seguir votando!',
  TIEBREAK_EXCLUDED: 'Descansa esta ronda. ¡Pronto podrás seguir votando!',
  NOT_ELIGIBLE: 'Tu familia no está en la lista confirmada de votantes de este concurso.',
  INVALID_SCORE: 'Calificación no válida.',
  INVALID_REQUEST: 'Solicitud no válida.',
  INVALID_STATE: 'Esta acción no está disponible en el estado actual del concurso.',
  STATE_CHANGE_FORBIDDEN: 'El estado del concurso solo puede cambiarse desde el centro de control.',
  RULES_LOCKED: 'Las reglas no pueden modificarse después de iniciar el concurso.',
  PHOTOS_LOCKED: 'Las fotografías no pueden modificarse después de iniciar el concurso.',
  PARTICIPANTS_LOCKED: 'Los participantes no pueden modificarse después de iniciar el concurso.',
  FAMILIES_LOCKED: 'Las familias no pueden modificarse después de iniciar el concurso.',
  CODES_LOCKED: 'Los códigos solo pueden generarse antes de iniciar el concurso.',
  NO_PHOTOS: 'Debes cargar al menos una fotografía.',
  PHOTOS_UNASSIGNED: 'Hay fotografías sin participante asociado.',
  PARTICIPANTS_WITHOUT_FAMILY: 'Hay participantes con fotografía que no tienen familia asociada.',
  NO_ELIGIBLE_VOTERS: 'No hay familias conectadas para confirmar como votantes.',
  NO_EXTENSIONS_LEFT: 'Ya no quedan extensiones de tiempo para esta ronda.',
  PARTICIPATION_ALREADY_MET: 'La participación mínima ya se alcanzó; no corresponde extender el tiempo.',
  EARLY_CLOSE_DISABLED: 'El cierre anticipado no está habilitado en las reglas de este evento.',
  NOT_ALL_VOTED: 'Solo puede cerrarse anticipadamente cuando todos los votantes habilitados han votado.',
  LOW_PARTICIPATION: 'La participación está por debajo del mínimo establecido.',
  ROUND_NOT_PENDING: 'La ronda no está pendiente.',
  PENDING_ROUNDS: 'Existen rondas pendientes. No se pueden declarar resultados definitivos.',
  NO_PENDING_TIEBREAK: 'No hay desempates pendientes.',
  RESULTS_NOT_READY: 'Los resultados aún no están disponibles.',
  RESULTS_IMMUTABLE: 'Los resultados cerrados no pueden modificarse.',
  CONFIRMATION_MISMATCH: 'El código de confirmación no coincide.',
  EVENT_IN_PROGRESS: 'No se puede eliminar un evento en curso.',
  EVENT_ARCHIVED: 'El evento está archivado.',
  NAME_REQUIRED: 'Escribe tu nombre (entre 2 y 40 letras) para entrar.',
  FAMILY_CODE_REQUIRED: 'Este evento requiere el código de tu familia (ZOO-XXXXXX).',
  DEMO_ONLY: 'Esta función solo está disponible en eventos de demostración.',
  PHOTO_LIMIT_REACHED: 'Se alcanzó el límite de fotografías del evento.',
  PUBLIC_CODE_ASSIGNED_BY_SYSTEM: 'Los identificadores anónimos los asigna el sistema.',
  FAMILY_NOT_FOUND: 'Familia no encontrada.',
  NETWORK: 'Sin conexión con el servidor. Reintentando…',
};

export class AppError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? MESSAGES[code] ?? code);
    this.name = 'AppError';
  }
}

export function messageFor(code: string | null | undefined): string {
  if (!code) return 'Ocurrió un error inesperado.';
  return MESSAGES[code] ?? 'Ocurrió un error inesperado.';
}

/** Extrae el código de error de una excepción de Supabase/PostgREST o de red. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const e = err as { message?: string; code?: string; details?: string } | undefined;
  const msg = e?.message ?? String(err);
  const known = Object.keys(MESSAGES).find((k) => msg.includes(k));
  if (known) return new AppError(known);
  if (/duplicate key|unique/i.test(msg)) return new AppError('DUPLICATE', 'Ya existe un registro con esos datos (duplicado).');
  if (/fetch|network|Failed to fetch|timeout|Load failed/i.test(msg)) return new AppError('NETWORK');
  if (e?.code === '42501' || /permission denied/i.test(msg)) return new AppError('NOT_AUTHORIZED');
  return new AppError('UNKNOWN', msg.length < 200 ? msg : 'Ocurrió un error inesperado.');
}
