import type { AgentRequestView } from '@calendar/agent/view';
import { useEffect, useState } from 'react';
import { Dialog } from '../Dialog.tsx';
import { useAgentsState } from './useAgentsState.ts';
import { Button } from '../ui/Button.tsx';
import { firstClick } from '../ui/firstClick.ts';

/** A request takes no answer, Later included, for this long after it appears. */
export const ARM_DELAY_MS = 700;

/**
 * One waiting request, in a dialog of its own. Mounted fresh per request
 * (keyed by its id), so it starts disarmed every time: a click or a key
 * meant for the request before it, or for what the person was doing as it
 * came up, neither answers it nor puts it aside unread. With every button
 * off as it opens, the focus goes to the panel, where Space and Return do
 * nothing: a title being typed must not press Later. `firstClick` is for a
 * double click slower than the delay; `Dialog` does the same for a click
 * beside it and for Escape held down.
 */
function RequestDialog({
  onLater,
  request,
  waiting,
}: {
  onLater: () => void;
  request: AgentRequestView;
  waiting: number;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const decide = async (decision: 'approve' | 'deny') => {
    setBusy(true);
    try {
      await window.calendarBridge.agentsDecide(request.id, decision);
    } catch {
      // The request stays pending and visible; the user can answer again.
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (armed) {
      onLater();
    }
  };

  return (
    <Dialog
      label="Agent request"
      onClose={close}
      panelClassName="w-[30rem] rounded-2xl bg-surface p-5 shadow-xl"
      zIndex={50}
    >
      <div data-testid="agent-approval">
        <p className="text-xs font-medium tracking-wide text-ink-secondary uppercase">
          {request.agentName} is asking
          {waiting > 1 ? ` · 1 of ${waiting}` : ''}
        </p>
        <h3 className="mt-1 font-medium break-words" data-testid="agent-approval-title">
          {request.summary.title}
        </h3>
        {/* Everything that will be written is here in full — long text scrolls, it is never cut. */}
        <ul className="mt-2 max-h-[50vh] space-y-1 overflow-y-auto text-sm break-words text-ink-secondary select-text">
          {request.summary.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <Button data-testid="agent-later" disabled={!armed} onClick={firstClick(onLater)}>
            Later
          </Button>
          <Button
            data-testid="agent-deny"
            disabled={busy || !armed}
            onClick={firstClick(() => void decide('deny'))}
          >
            Decline
          </Button>
          <Button
            data-testid="agent-approve"
            disabled={busy || !armed}
            onClick={firstClick(() => void decide('approve'))}
            variant="primary"
          >
            Approve
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * The "ask me first" prompt: whenever an agent's write is waiting, the
 * window shows what the app is about to do — text the app wrote from the
 * resolved request, never the agent's own description — and takes the
 * answer. Dismissing it decides nothing; the request stays listed under
 * Settings → Agents until it is answered or expires.
 */
export function AgentApprovalDialog() {
  const state = useAgentsState();
  const [dismissed, setDismissed] = useState<ReadonlyArray<string>>([]);

  const waiting = (state?.pending ?? []).filter((request) => !dismissed.includes(request.id));
  const request = waiting[0];
  if (!request) {
    return null;
  }
  const later = () => setDismissed([...dismissed, request.id]);

  return (
    <RequestDialog key={request.id} onLater={later} request={request} waiting={waiting.length} />
  );
}
