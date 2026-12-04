import { createContext, useContext } from 'react';
import type { EventRow, EventSettingsRow } from '@/types/domain';

export interface EventCtx {
  event: EventRow;
  settings: EventSettingsRow;
  reload: () => Promise<void>;
  isAdmin: boolean;
}

export const EventContext = createContext<EventCtx | null>(null);

export function useEventCtx(): EventCtx {
  const ctx = useContext(EventContext);
  if (!ctx) throw new Error('useEventCtx fuera de EventContext');
  return ctx;
}
