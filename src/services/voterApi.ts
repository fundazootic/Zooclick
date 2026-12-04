import type { VoterState } from '@/types/domain';
import { callRpc } from './rpc';

type Fail = { ok: false; error: string };

export interface ActivationResult {
  ok: true;
  session_token: string;
  family_label: string;
  event_code: string;
}

/** Opciones públicas de ingreso del evento (migración 0007). */
export interface JoinOptions {
  event_code: string;
  name: string;
  is_demo: boolean;
  status: string;
  access_mode: 'general' | 'family_codes';
  ask_voter_name: boolean;
  open_join: boolean;
}

export interface VoteResult {
  ok: true;
  score: number;
  revision: number;
  round_id: string;
  replay: boolean;
}

const SESSION_PREFIX = 'zooclick:session:';

/**
 * El token de sesión se guarda en localStorage solo como "llave" para recuperar la sesión.
 * La autorización real ocurre en el servidor: el token se valida contra su hash, puede ser
 * revocado por el administrador y nunca determina permisos por sí mismo.
 */
export const sessionStore = {
  get: (eventCode: string) => {
    try {
      return localStorage.getItem(SESSION_PREFIX + eventCode);
    } catch {
      return null;
    }
  },
  set: (eventCode: string, token: string) => {
    try {
      localStorage.setItem(SESSION_PREFIX + eventCode, token);
    } catch {
      /* modo privado: la sesión vivirá solo en memoria */
    }
  },
  clear: (eventCode: string) => {
    try {
      localStorage.removeItem(SESSION_PREFIX + eventCode);
    } catch {
      /* ignorar */
    }
  },
};

export const voterApi = {
  activate: (eventCode: string, accessCode: string, deviceLabel: string) =>
    callRpc<ActivationResult | Fail>('activate_voter', {
      p_event_code: eventCode,
      p_access_code: accessCode,
      p_device_label: deviceLabel.slice(0, 120),
    }),
  joinOptions: (eventCode: string) => callRpc<JoinOptions | null>('get_join_options', { p_event_code: eventCode }),
  /** Ingreso con el código general del evento (o en demostraciones). */
  join: (eventCode: string, name: string | null, deviceLabel: string) =>
    callRpc<ActivationResult | Fail>('join_event', { p_event_code: eventCode, p_name: name, p_device_label: deviceLabel.slice(0, 120) }),
  /** Compatibilidad: entrar sin código en demostraciones (servidor sin migración 0007). */
  joinDemo: (eventCode: string, deviceLabel: string) =>
    callRpc<ActivationResult | Fail>('join_demo_guest', { p_event_code: eventCode, p_device_label: deviceLabel.slice(0, 120) }),
  state: (token: string) => callRpc<VoterState | Fail>('get_voter_state', { p_token: token }),
  vote: (token: string, roundId: string, score: number, idempotencyKey: string) =>
    callRpc<VoteResult | Fail>(
      'cast_vote',
      {
        p_token: token,
        p_round_id: roundId,
        p_score: score,
        p_idempotency_key: idempotencyKey,
      },
      6_000, // el voto se reintenta con la misma clave: mejor fallar pronto que esperar toda la ronda
    ),
};
