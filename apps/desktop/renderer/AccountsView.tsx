import {
  removeAccountQuestion,
  useAccounts,
  useBackendMutations,
  useCalendars,
  useGuardedMutations,
  usePendingOpsRead,
  useSyncStatus,
  errorMessage,
} from '@calendar/app-state';
import {
  type Account,
  historyStatusLabel,
  isAppleCalendarAccount,
  isAppleRemindersAccount,
  isSignInCancelled,
} from '@calendar/core';
import { useState } from 'react';
import { CalendarColorButton } from './CalendarColorButton.tsx';
import { CalendarDialog, type CalendarDialogRequest } from './calendars/CalendarDialogs.tsx';
import { CalendarMenu, type CalendarMenuAt } from './calendars/CalendarMenu.tsx';
import { CALLOUT_CLASS } from './ui/calloutStyles.ts';
import { LossConfirm } from './ui/LossConfirm.tsx';
import { TEXT_LINK_CLASS } from './ui/buttonStyles.ts';
import { Button } from './ui/Button.tsx';
import { MoreIcon } from './ui/icons.tsx';

/** The connected accounts and their calendars: the top of the settings window's Accounts pane. */
export function AccountsView() {
  const accounts = useAccounts();
  const syncStatus = useSyncStatus();
  // An account that cannot sync (re-auth pending) never finishes an
  // import, so "importing" would be a lie there; what it already holds
  // is still worth stating.
  const historyLine = (account: Account): string | null => {
    const status = syncStatus.find((entry) => entry.accountId === account.id);
    if (!status || (status.importing && account.status !== 'ok')) {
      return null;
    }
    return historyStatusLabel(status);
  };
  const calendars = useCalendars();
  const mutations = useBackendMutations();
  const guarded = useGuardedMutations();
  // Not `usePendingOps`: its empty fallback while loading would read as
  // "nothing unsynced". The question re-renders as the read lands.
  const pendingOps = usePendingOpsRead();
  const [menu, setMenu] = useState<CalendarMenuAt | null>(null);
  const [dialog, setDialog] = useState<CalendarDialogRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The account whose Remove is waiting for a yes (see removeAccountQuestion). */
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);
  /**
   * A removal that would lose items for good (their Apple calendar or list
   * was deleted), waiting for a yes: the backend's question.
   */
  const [losing, setLosing] = useState<{
    readonly accountId: string;
    readonly question: string;
  } | null>(null);

  // Never rejects (askingMutation): what it resolves to is a question, or done.
  const removeNow = (accountId: string, confirmSourceLoss?: true) => {
    setLosing(null);
    void guarded.removeAccount({ accountId, confirmSourceLoss }).then((question) => {
      if (question !== undefined) {
        setLosing({ accountId, question });
      }
    });
  };

  const remove = (account: Account) => {
    if (removeAccountQuestion(account, pendingOps)) {
      setConfirmingRemove(account.id);
      return;
    }
    removeNow(account.id);
  };

  /** `loginHint`: the account being reconnected — Google opens on it. */
  const addAccount = async (loginHint?: string) => {
    setBusy(true);
    setError(null);
    try {
      await mutations.addAccount(loginHint === undefined ? {} : { loginHint });
    } catch (error) {
      // Cancelled in the browser or here: nothing went wrong.
      if (!isSignInCancelled(error)) {
        setError(errorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center justify-between">
        <h2 className="font-medium">Connected accounts</h2>
        {busy ? (
          <span className="flex items-center gap-2 text-sm text-ink-secondary">
            Waiting for Google in your browser…
            <Button
              data-testid="sign-in-cancel"
              onClick={() => void window.calendarBridge.authCancel()}
              size="sm"
            >
              Cancel
            </Button>
          </span>
        ) : (
          <Button onClick={() => void addAccount()} variant="primary">
            Add Google Account
          </Button>
        )}
      </header>

      {error ? (
        <div className="select-text rounded-control bg-fill p-3 text-sm whitespace-pre-wrap text-danger">
          {error}
        </div>
      ) : null}

      {accounts.length === 0 && !error ? (
        <p className="text-ink-secondary">
          No Google accounts connected yet. Add one to see your calendars.
        </p>
      ) : null}

      {accounts.map((account) => (
        <section className="rounded-popover bg-surface-subtle p-4" key={account.id}>
          <div className="flex items-center justify-between">
            <div>
              <p className="select-text font-medium">{account.displayName ?? account.email}</p>
              {historyLine(account) ? (
                <p
                  className="text-xs text-ink-secondary"
                  data-testid={`sync-history-${account.id}`}
                >
                  {historyLine(account)}
                </p>
              ) : null}
              <p className="select-text text-sm text-ink-secondary">
                {account.provider === 'apple' ? 'This Mac' : account.email}
                {account.status === 'reauth_required' ? (
                  account.provider === 'apple' ? (
                    <span className="ml-2 text-warning">
                      Access off — allow{' '}
                      {isAppleCalendarAccount(account) ? 'Calendars' : 'Reminders'} in System
                      Settings › Privacy & Security.
                    </span>
                  ) : (
                    <button
                      className={`ml-2 ${TEXT_LINK_CLASS}`}
                      disabled={busy}
                      onClick={() => void addAccount(account.email)}
                      type="button"
                    >
                      {account.displayName ? 'Sign in again' : 'Sign in'}
                    </button>
                  )
                ) : null}
              </p>
            </div>
            <Button
              data-testid={`remove-account-${account.id}`}
              onClick={() => remove(account)}
              size="sm"
              variant="danger"
            >
              Remove
            </Button>
          </div>
          {confirmingRemove === account.id ? (
            <RemoveAccountConfirm
              onCancel={() => setConfirmingRemove(null)}
              onRemove={() => {
                setConfirmingRemove(null);
                removeNow(account.id);
              }}
              question={removeAccountQuestion(account, pendingOps)}
            />
          ) : null}
          {losing?.accountId === account.id ? (
            <div className="mt-3">
              <LossConfirm
                confirmLabel="Delete and Remove"
                onCancel={() => setLosing(null)}
                onConfirm={() => removeNow(account.id, true)}
                question={losing.question}
              />
            </div>
          ) : null}
          <ul className="mt-3 space-y-1">
            {calendars
              .filter((calendar) => calendar.accountId === account.id)
              .map((calendar) => (
                <li
                  className="flex items-center gap-2 text-sm"
                  key={`${calendar.accountId}:${calendar.id}`}
                >
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input
                      checked={calendar.isVisible}
                      onChange={(changeEvent) =>
                        void guarded.setCalendarVisible({
                          accountId: calendar.accountId,
                          calendarId: calendar.id,
                          isVisible: changeEvent.target.checked,
                        })
                      }
                      type="checkbox"
                    />
                    <span className="truncate">{calendar.summary}</span>
                    {calendar.isPrimary ? (
                      <span className="text-xs text-ink-secondary">primary</span>
                    ) : null}
                  </label>
                  <CalendarColorButton calendar={calendar} />
                  {calendar.removal === undefined ? (
                    // The primary calendar has no menu; its color button keeps the column.
                    <span aria-hidden className="w-7 shrink-0" />
                  ) : (
                    <Button
                      aria-label={`${calendar.summary}: options`}
                      className="w-7 px-0"
                      data-testid={`calendar-options-${calendar.id}`}
                      onClick={(clickEvent) => {
                        const rect = clickEvent.currentTarget.getBoundingClientRect();
                        const anchor = { above: rect.top - 4, x: rect.right, y: rect.bottom + 4 };
                        setMenu({ anchor, calendar });
                      }}
                      size="xs"
                      title="Rename or remove"
                    >
                      <MoreIcon size={14} />
                    </Button>
                  )}
                </li>
              ))}
          </ul>
          {account.status === 'ok' && !isAppleRemindersAccount(account) ? (
            <Button
              className="mt-3"
              data-testid={`new-calendar-${account.id}`}
              onClick={() => setDialog({ accountId: account.id, kind: 'new' })}
              size="sm"
            >
              New Calendar…
            </Button>
          ) : null}
        </section>
      ))}
      <CalendarMenu align="end" at={menu} onChoose={setDialog} onClose={() => setMenu(null)} />
      {dialog ? <CalendarDialog onClose={() => setDialog(null)} request={dialog} /> : null}
    </div>
  );
}

/** The yes/no under an account before it, and its unsynced changes, are removed. */
function RemoveAccountConfirm({
  onCancel,
  onRemove,
  question,
}: {
  onCancel: () => void;
  onRemove: () => void;
  question: ReturnType<typeof removeAccountQuestion>;
}) {
  return (
    <div
      className={`${CALLOUT_CLASS.danger} mt-3 p-3 text-sm`}
      data-testid="remove-account-confirm"
      role="alertdialog"
    >
      <p className="font-medium">{question?.title}</p>
      <p className="mt-1 text-ink-secondary">{question?.message}</p>
      <div className="mt-3 flex justify-end gap-2">
        <Button autoFocus onClick={onCancel} size="sm">
          Cancel
        </Button>
        <Button
          data-testid="remove-account-yes"
          // Only once the unsynced changes were counted (removeAccountQuestion).
          disabled={!question?.canRemove}
          onClick={onRemove}
          size="sm"
          variant="destructive"
        >
          Remove
        </Button>
      </div>
    </div>
  );
}
