import type { PublicState, RoundProgress } from '@/types/domain';
import { callRpc } from './rpc';

export const publicApi = {
  getState: (eventCode: string) => callRpc<PublicState | null>('get_public_state', { p_event_code: eventCode }),
  tick: (eventCode: string) => callRpc<PublicState | null>('tick_event', { p_event_code: eventCode }),
  progress: (eventCode: string) => callRpc<RoundProgress | null>('get_round_progress', { p_event_code: eventCode }),
  serverTime: () => callRpc<string>('server_time'),
};
