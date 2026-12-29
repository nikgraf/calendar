import type { AgentPolicy, CalendarLevel, TaskListLevel } from '@calendar/agent/policy';
import {
  CALENDAR_LEVELS,
  calendarOverride,
  cliExample,
  GUESTS_LABEL,
  GUESTS_OPTIONS,
  LEVEL_LABEL,
  mcpConfigSnippet,
  offeredLevels,
  rebasePolicy,
  TASK_LIST_LEVELS,
  taskListOverride,
  withCalendarLevel,
  withTaskListLevel,
} from '@calendar/agent/policyEdit';
import type { AgentRequestView, AgentsState, AgentView } from '@calendar/agent/view';
import { errorMessage, useAccounts, useCalendars, useTaskLists } from '@calendar/app-state';
import {
  type Account,
  isAppleCalendarAccount,
  isAppleRemindersAccount,
  isCalendarWritable,
  isTaskListWritable,
} from '@calendar/core';
import { useEffect, useId, useState } from 'react';
import { Button } from '../ui/Button.tsx';
import { CALLOUT_CLASS } from '../ui/calloutStyles.ts';
import { Copyable } from '../ui/Copyable.tsx';
import { ARM_DELAY_MS } from './AgentApprovalDialog.tsx';
import { type AgentAction, agentActionQuestion } from './agentActions.ts';
import { CommandLinkLine } from './CommandLinkLine.tsx';
import { useAgentsLoad } from './useAgentsState.ts';
import { TEXT_LINK_CLASS } from '../ui/buttonStyles.ts';
import { FIELD_CLASS } from '../ui/fieldStyles.ts';
import { firstClick } from '../ui/firstClick.ts';

const SELECT = 'w-44 shrink-0 rounded-md bg-fill px-1.5 py-1 text-xs';
const DEFAULT = '__default__';

const shortPath = (path: string): string => path.replace(/^\/Users\/[^/]+/, '~');

const timeLabel = (epochMs: number): string =>
  new Date(epochMs).toLocaleString(undefined, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
  });

const accountLabel = (account: Account | undefined): string => {
  if (!account) {
    return 'Unknown account';
  }
  if (isAppleCalendarAccount(account)) {
    return 'Apple Calendar';
  }
  if (isAppleRemindersAccount(account)) {
    return 'Apple Reminders';
  }
  return account.email;
};

const STATUS_LABEL: Record<AgentRequestView['status'], string> = {
  approved: 'Running…',
  blocked: 'Blocked by the grant',
  denied: 'Declined by you',
  done: 'Done',
  expired: 'Expired',
  failed: 'Failed',
  pending: 'Waiting for you',
};

/** A token the app cannot show again, and whose it is. */
interface NewToken {
  readonly agentId: string;
  readonly name: string;
  readonly token: string;
}

/** Turns true ARM_DELAY_MS after the mount, as in the approval dialog. */
const useArmed = (): boolean => {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return armed;
};

/**
 * Puts one token away, inert for a moment after it mounts. Keyed by every
 * token on show: when one is put away the next panel slides up, and the
 * second click of a double click must not put that one away unread.
 */
function TokenDone({ onDone }: { onDone: () => void }) {
  const armed = useArmed();
  return (
    <Button
      className="mt-3"
      data-testid="agent-token-done"
      disabled={!armed}
      onClick={firstClick(onDone)}
    >
      Done
    </Button>
  );
}

/** Shown once, right after a token was created or replaced. */
function TokenPanel({
  command,
  onDone,
  onShow,
  shown: { name, token },
}: {
  command: AgentsState['command'];
  onDone: () => void;
  /** Every token on show, as one key. */
  onShow: string;
  shown: NewToken;
}) {
  return (
    <div className={`${CALLOUT_CLASS.warning} mt-3 p-3`} data-testid="agent-token-panel">
      <p className="text-sm font-medium">Token for {name}</p>
      <p className="mt-1 text-xs text-ink-secondary">
        Copy it now — Maytide keeps only a fingerprint and cannot show it again. Anyone with this
        token can do what this agent may do.
      </p>
      <Copyable label="Token" testId="agent-token" text={token} />
      <Copyable
        label="MCP configuration"
        testId="agent-mcp-config"
        text={mcpConfigSnippet(command, token)}
      />
      <Copyable
        label="Or from a shell"
        testId="agent-cli-example"
        text={cliExample(command, token)}
      />
      <TokenDone key={onShow} onDone={onDone} />
    </div>
  );
}

function LevelSelect<Level extends CalendarLevel>({
  ariaLabel,
  defaultLevel,
  levels,
  onChange,
  testId,
  value,
}: {
  ariaLabel: string;
  /** Present on a per-item select: the level "Default" currently stands for. */
  defaultLevel?: Level;
  levels: ReadonlyArray<Level>;
  onChange: (level: Level | undefined) => void;
  testId: string;
  value: Level | undefined;
}) {
  return (
    <select
      aria-label={ariaLabel}
      className={SELECT}
      data-testid={testId}
      // "Default" is none of the levels: it picks undefined.
      onChange={(event) => onChange(levels.find((level) => level === event.target.value))}
      value={value ?? DEFAULT}
    >
      {defaultLevel === undefined ? null : (
        <option value={DEFAULT}>Default ({LEVEL_LABEL[defaultLevel]})</option>
      )}
      {levels.map((level) => (
        <option key={level} value={level}>
          {LEVEL_LABEL[level]}
        </option>
      ))}
    </select>
  );
}

/** The grant editor of one agent: defaults, per-calendar and per-list levels, guests, contacts. */
function GrantEditor({
  agent,
  persist,
}: {
  agent: AgentView;
  persist: (edit: { base: AgentPolicy; policy: AgentPolicy }) => void;
}) {
  const accounts = useAccounts();
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  // Edits build on the last edit, not on the last state the main process
  // sent back: two quick changes must not overwrite each other.
  const [policy, setPolicy] = useState(agent.policy);
  // A grant changed elsewhere meanwhile (an approved create_calendar adds
  // its calendar) is taken in under the edits made here, during render
  // (the React-sanctioned form of adjusting state on a prop change).
  const [known, setKnown] = useState(agent.policy);
  if (agent.policy !== known) {
    setKnown(agent.policy);
    setPolicy(rebasePolicy(known, policy, agent.policy));
  }
  // Main makes only this edit, on the grant it holds by then.
  const save = (next: AgentPolicy) => {
    setPolicy(next);
    persist({ base: policy, policy: next });
  };
  const accountOf = (id: string) => accounts.find((account) => account.id === id);

  return (
    <div className="mt-3 space-y-4 border-t border-hairline pt-3" data-testid="agent-grant">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-medium">Calendars</h4>
          <LevelSelect
            ariaLabel="Default access to calendars"
            levels={CALENDAR_LEVELS}
            onChange={(level) => save({ ...policy, calendarDefault: level ?? 'none' })}
            testId="agent-calendar-default"
            value={policy.calendarDefault}
          />
        </div>
        <ul className="mt-2 space-y-1">
          {calendars.map((calendar) => {
            const target = { accountId: calendar.accountId, calendarId: calendar.id };
            const override = calendarOverride(policy, target);
            return (
              <li
                className="flex items-center gap-2 text-sm"
                key={`${calendar.accountId}:${calendar.id}`}
              >
                <span
                  className="inline-block size-3 shrink-0 rounded-full"
                  style={{ backgroundColor: calendar.colorHex }}
                />
                <span className="min-w-0 flex-1 truncate">
                  {calendar.summary}
                  <span className="ml-1 text-xs text-ink-secondary">
                    {accountLabel(accountOf(calendar.accountId))}
                  </span>
                </span>
                {calendar.isVisible ? (
                  <LevelSelect
                    ariaLabel={`Access to ${calendar.summary}`}
                    defaultLevel={policy.calendarDefault}
                    levels={offeredLevels(CALENDAR_LEVELS, isCalendarWritable(calendar), override)}
                    onChange={(level) => save(withCalendarLevel(policy, target, level))}
                    testId={`agent-calendar-${calendar.id}`}
                    value={override}
                  />
                ) : (
                  <span className="text-xs text-ink-secondary">
                    Hidden — not available to agents
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-medium">Task lists</h4>
          <LevelSelect<TaskListLevel>
            ariaLabel="Default access to task lists"
            levels={TASK_LIST_LEVELS}
            onChange={(level) => save({ ...policy, taskListDefault: level ?? 'none' })}
            testId="agent-list-default"
            value={policy.taskListDefault}
          />
        </div>
        <ul className="mt-2 space-y-1">
          {taskLists.map((list) => {
            const target = { accountId: list.accountId, taskListId: list.id };
            const override = taskListOverride(policy, target);
            return (
              <li className="flex items-center gap-2 text-sm" key={`${list.accountId}:${list.id}`}>
                <span className="min-w-0 flex-1 truncate">
                  {list.title}
                  <span className="ml-1 text-xs text-ink-secondary">
                    {accountLabel(accountOf(list.accountId))}
                  </span>
                </span>
                {list.isVisible ? (
                  <LevelSelect<TaskListLevel>
                    ariaLabel={`Access to ${list.title}`}
                    defaultLevel={policy.taskListDefault}
                    levels={offeredLevels(TASK_LIST_LEVELS, isTaskListWritable(list), override)}
                    onChange={(level) => save(withTaskListLevel(policy, target, level))}
                    testId={`agent-list-${list.id}`}
                    value={override}
                  />
                ) : (
                  <span className="text-xs text-ink-secondary">
                    Hidden — not available to agents
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-2">
        <label className="flex items-center justify-between gap-2 text-sm">
          <span>
            Events with guests
            <span className="block text-xs text-ink-secondary">
              Creating, changing or deleting them emails the guests.
            </span>
          </span>
          <select
            aria-label="Events with guests"
            className={SELECT}
            data-testid="agent-guests"
            onChange={(event) => {
              const guests = GUESTS_OPTIONS.find((option) => option === event.target.value);
              if (guests !== undefined) {
                save({ ...policy, guests });
              }
            }}
            value={policy.guests}
          >
            {GUESTS_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {GUESTS_LABEL[option]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            checked={policy.contacts}
            data-testid="agent-contacts"
            onChange={(event) => save({ ...policy, contacts: event.target.checked })}
            type="checkbox"
          />
          Search my contacts
        </label>
      </div>
    </div>
  );
}

function RequestRow({ request }: { request: AgentRequestView }) {
  return (
    <li className="text-sm" data-testid="agent-activity-row">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate">
          <span className="font-medium">{request.agentName}</span> · {request.summary.title}
        </span>
        <span className="shrink-0 text-xs text-ink-secondary">{timeLabel(request.createdAt)}</span>
      </div>
      <div
        className={`text-xs ${request.status === 'done' ? 'text-ink-secondary' : 'text-warning'}`}
      >
        {STATUS_LABEL[request.status]}
        {request.error ? ` — ${request.error.message}` : ''}
      </div>
    </li>
  );
}

/**
 * Settings → Agents: who may reach the calendar from outside the app, and
 * with what. Grants are made here — nothing an agent can call, and
 * nothing in the settings file, creates an agent or changes its grant,
 * bar the write entry an approved create_calendar adds for its calendar.
 */
export function AgentsSection() {
  const { error, retry, state } = useAgentsLoad();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // Every token not put away yet, one per agent: another agent's new token
  // must not take the place of one that cannot be shown again.
  const [tokens, setTokens] = useState<ReadonlyArray<NewToken>>([]);
  const [asking, setAsking] = useState<{ action: AgentAction; id: string } | null>(null);

  if (!state) {
    // A failed read says so: a blank pane read as "there is nothing here".
    return error === null ? null : (
      <section className="rounded-popover bg-surface-subtle p-4" data-testid="agents-section">
        <h2 className="font-medium">Agents</h2>
        <p className="mt-1 text-sm text-ink-secondary" data-testid="agents-error" role="alert">
          The agents could not be loaded: {error}
        </p>
        <Button className="mt-3" data-testid="agents-retry" onClick={retry}>
          Try again
        </Button>
      </section>
    );
  }

  const attempt = async (task: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await task();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const dropToken = (agentId: string) =>
    setTokens((shown) => shown.filter((entry) => entry.agentId !== agentId));
  // An agent's replaced token stopped working: the new one takes its place.
  const showToken = (next: NewToken) =>
    setTokens((shown) => [...shown.filter((entry) => entry.agentId !== next.agentId), next]);

  const create = () =>
    attempt(async () => {
      const created = await window.calendarBridge.agentsCreate(name.trim());
      setName('');
      showToken({ agentId: created.agent.id, name: created.agent.name, token: created.token });
      setOpenId(created.agent.id);
    });

  const rotate = (agent: AgentView) =>
    attempt(async () => {
      const rotated = await window.calendarBridge.agentsRotate(agent.id);
      if (rotated) {
        showToken({ agentId: agent.id, name: agent.name, token: rotated.token });
      }
    });

  const remove = (agent: AgentView) =>
    attempt(async () => {
      await window.calendarBridge.agentsRemove(agent.id);
      // Only what is the agent's goes with it.
      dropToken(agent.id);
      setOpenId((open) => (open === agent.id ? null : open));
    });

  const decide = (request: AgentRequestView, decision: 'approve' | 'deny') =>
    attempt(async () => {
      await window.calendarBridge.agentsDecide(request.id, decision);
    });
  const tokensOnShow = tokens.map((entry) => entry.token).join(' ');
  // Answering one request, or putting a token above away, moves another
  // request under the pointer; every row disarms whenever the requests or
  // the tokens change (PendingChoice).
  const pendingKey = [...state.pending.map((request) => request.id), tokensOnShow].join(' ');

  return (
    <section className="rounded-popover bg-surface-subtle p-4" data-testid="agents-section">
      <h2 className="font-medium">Agents</h2>
      <p className="mt-1 text-sm text-ink-secondary">
        Let other agents on this Mac read and change your calendars and tasks through Maytide, over
        MCP or the command line. Each agent gets its own token and only the access you give it here.
      </p>
      {error === null ? null : (
        <p className="mt-2 text-xs text-danger" data-testid="agents-error" role="alert">
          The agents could not be refreshed ({error}), so this may be out of date.{' '}
          <button
            className={TEXT_LINK_CLASS}
            data-testid="agents-retry"
            onClick={retry}
            type="button"
          >
            Try again
          </button>
        </p>
      )}

      {state.agents.length === 0 ? null : (
        <ul className="mt-3 space-y-3">
          {state.agents.map((agent) => (
            <li
              className="rounded-lg border border-hairline p-3"
              data-agent-name={agent.name}
              data-testid="agent-row"
              key={agent.id}
            >
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{agent.name}</p>
                  <p className="text-xs text-ink-secondary">
                    {agent.lastUsedAt === undefined
                      ? 'Never connected'
                      : `Last used ${timeLabel(agent.lastUsedAt)}`}
                  </p>
                </div>
                <Button
                  aria-expanded={openId === agent.id}
                  data-testid="agent-edit"
                  onClick={() => setOpenId(openId === agent.id ? null : agent.id)}
                  size="xs"
                >
                  {openId === agent.id ? 'Close' : 'Access…'}
                </Button>
                <Button
                  data-testid="agent-rotate"
                  disabled={busy}
                  onClick={() => setAsking({ action: 'rotate', id: agent.id })}
                  size="xs"
                >
                  New token
                </Button>
                <Button
                  aria-label={`Remove ${agent.name}`}
                  data-testid="agent-remove"
                  disabled={busy}
                  onClick={() => setAsking({ action: 'remove', id: agent.id })}
                  size="xs"
                  variant="danger"
                >
                  Remove
                </Button>
              </div>
              {asking?.id === agent.id ? (
                <AgentActionConfirm
                  action={asking.action}
                  busy={busy}
                  name={agent.name}
                  onCancel={() => setAsking(null)}
                  onConfirm={() => {
                    setAsking(null);
                    void (asking.action === 'rotate' ? rotate(agent) : remove(agent));
                  }}
                  waiting={state.pending.filter((request) => request.agentId === agent.id).length}
                />
              ) : null}
              {openId === agent.id ? (
                <GrantEditor
                  agent={agent}
                  key={agent.id}
                  persist={(edit) =>
                    void attempt(async () => {
                      await window.calendarBridge.agentsUpdate(agent.id, edit);
                    })
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {tokens.map((shown) => (
        <TokenPanel
          command={state.command}
          key={shown.token}
          onDone={() => dropToken(shown.agentId)}
          onShow={tokensOnShow}
          shown={shown}
        />
      ))}

      <form
        className="mt-3 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() !== '') {
            void create();
          }
        }}
      >
        <input
          aria-label="Agent name"
          className={FIELD_CLASS}
          data-testid="agent-name"
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name, e.g. Hermes"
          value={name}
        />
        <Button
          className="shrink-0"
          data-testid="agent-create"
          disabled={busy || name.trim() === ''}
          submit
        >
          Add agent
        </Button>
      </form>

      {state.pending.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-medium">Waiting for you</h3>
          <ul className="mt-2 space-y-2">
            {state.pending.map((request) => (
              <li
                className={`${CALLOUT_CLASS.warning} p-2 text-sm`}
                data-testid="agent-pending-row"
                key={request.id}
              >
                <p>
                  <span className="font-medium">{request.agentName}</span> · {request.summary.title}
                </p>
                <ul className="mt-1 max-h-40 overflow-y-auto text-xs break-words text-ink-secondary">
                  {request.summary.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <PendingChoice
                  busy={busy}
                  // Remounted whenever either list changes, so it starts disarmed.
                  key={pendingKey}
                  onApprove={() => void decide(request, 'approve')}
                  onDecline={() => void decide(request, 'deny')}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {state.activity.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-medium">Recent activity</h3>
          <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto" data-testid="agent-activity">
            {state.activity.map((request) => (
              <RequestRow key={request.id} request={request} />
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-3 text-xs text-ink-secondary" data-testid="agents-status">
        {state.error
          ? `Not listening: ${state.error}`
          : state.listening
            ? `Listening on ${shortPath(state.socketPath)} — this Mac only.`
            : 'Not listening: there are no agents.'}{' '}
        A grant limits agents that connect here; it does not protect your data from other software
        running as you.
      </p>
      <CommandLinkLine link={state.commandLink} name={state.command.name} />
      {notice ? (
        <p className="mt-2 text-xs text-warning" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Decline / Approve for one waiting request, inert for ARM_DELAY_MS after
 * it mounts — as in the approval dialog. Keyed by the whole list and the
 * tokens shown above it: when one of either leaves and a request slides up,
 * the second click of a double click lands on buttons that are not armed yet,
 * and `firstClick` ignores one that comes later.
 */
function PendingChoice({
  busy,
  onApprove,
  onDecline,
}: {
  busy: boolean;
  onApprove: () => void;
  onDecline: () => void;
}) {
  const armed = useArmed();
  return (
    <div className="mt-2 flex gap-2">
      <Button
        data-testid="agent-pending-decline"
        disabled={busy || !armed}
        onClick={firstClick(onDecline)}
      >
        Decline
      </Button>
      <Button
        data-testid="agent-pending-approve"
        disabled={busy || !armed}
        onClick={firstClick(onApprove)}
        variant="primary"
      >
        Approve
      </Button>
    </div>
  );
}

/**
 * Asks before a new token or a removal: both cut a connected agent off at
 * once and cannot be undone. Cancel is focused, so Return keeps things as
 * they are.
 */
function AgentActionConfirm({
  action,
  busy,
  name,
  onCancel,
  onConfirm,
  waiting,
}: {
  action: AgentAction;
  busy: boolean;
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
  waiting: number;
}) {
  const question = agentActionQuestion(action, name, waiting);
  // Focus lands on Cancel: the dialog's name and description are what a
  // screen reader announces with it — the question and what cannot be undone.
  const id = useId();
  return (
    <div
      aria-describedby={`${id}-detail`}
      aria-labelledby={`${id}-title`}
      className="mt-2 rounded-control border border-hairline bg-fill p-2 text-sm"
      data-testid="agent-confirm"
      role="alertdialog"
    >
      <p className="font-medium" id={`${id}-title`}>
        {question.title}
      </p>
      <p className="mt-0.5 text-xs text-ink-secondary" id={`${id}-detail`}>
        {question.detail}
      </p>
      <div className="mt-2 flex justify-end gap-2">
        <Button autoFocus data-testid="agent-confirm-no" onClick={onCancel} size="sm">
          Cancel
        </Button>
        <Button
          data-testid="agent-confirm-yes"
          disabled={busy}
          onClick={onConfirm}
          size="sm"
          variant="destructive"
        >
          {question.confirm}
        </Button>
      </div>
    </div>
  );
}
