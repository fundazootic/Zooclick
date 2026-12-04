import type { VoterState } from '@/types/domain';
import { callRpc } from './rpc';

type Fail = { ok: false; error: string };

export interface ActivationResult {
  ok: true;
  session_token: string;
  family_label: string;
  event_code: string;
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
  /** Solo en eventos de demostración: entrar sin código familiar. */
  joinDemo: (eventCode: string, deviceLabel: string) =>
    callRpc<ActivationResult | Fail>('join_demo_guest', { p_event_code: eventCode, p_device_label: deviceLabel.slice(0, 120) }),
  state: (token: string) => callRpc<VoterState | Fail>('get_voter_state', { p_token: token }),
  vote: (token: string, roundId: string, score: number, idempotencyKey: string) =>
    callRpc<VoteResult | Fail>('cast_vote', {
      p_token: token,
      p_round_id: roundId,
      p_score: score,
      p_idempotency_key: idempotencyKey,
    }),
};
