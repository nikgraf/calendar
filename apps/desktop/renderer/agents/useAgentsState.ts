import type { AgentsState } from '@calendar/agent/view';
import { useLoaded } from '@calendar/app-state';
import { agentsErrorMessage } from './agentActions.ts';

export interface AgentsLoad {
  /** Why the last read failed; null while it succeeds or runs. */
  readonly error: string | null;
  /** Reads again, after a failure. */
  readonly retry: () => void;
  /**
   * The last state read; null until a read succeeded. A failed refresh
   * keeps it (with `error` set): a token shown once must not vanish.
   */
  readonly state: AgentsState | null;
}

/**
 * Read as the view opens, and again at every change the main process
 * tells of (its first one comes at once).
 */
export const useAgentsLoad = (): AgentsLoad => {
  const { error, reload, value } = useLoaded(() => window.calendarBridge.agentsState(), {
    describe: agentsErrorMessage,
    subscribe: (source) => window.calendarBridge.onAgentsChanged(() => void source.reload()),
  });
  return { error, retry: () => void reload(), state: value };
};

/** The state alone, for views that show nothing without it (the approval dialog). */
export const useAgentsState = (): AgentsState | null => useAgentsLoad().state;
