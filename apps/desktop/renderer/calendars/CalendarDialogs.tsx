import {
  calendarChangeFailure,
  errorMessage,
  googleAccountsForNewCalendar,
  removeCalendarQuestion,
  useAccounts,
  useAction,
  useBackendMutations,
  useMirrors,
  usePendingOpsRead,
} from '@calendar/app-state';
import { type CalendarInfo, isSignInCancelled, type MirrorCalendarRef } from '@calendar/core';
import { type ReactNode, useState } from 'react';
import { Dialog } from '../Dialog.tsx';
import { Button, type ButtonVariant } from '../ui/Button.tsx';
import { FIELD_CLASS, LABEL_CLASS } from '../ui/fieldStyles.ts';

/** What a calendar's menu opens: a calendar to make, to rename, or to delete or leave. */
export type CalendarDialogRequest =
  | { readonly accountId: string; readonly kind: 'new' }
  | { readonly calendar: CalendarInfo; readonly kind: 'remove' }
  | { readonly calendar: CalendarInfo; readonly kind: 'rename' };

/** The dialog a menu asked for, in Settings › Accounts and in the sidebar. */
export function CalendarDialog({
  onClose,
  request,
}: {
  readonly onClose: () => void;
  readonly request: CalendarDialogRequest;
}) {
  switch (request.kind) {
    case 'new':
      return (
        <NewCalendarDialog accountId={request.accountId} onClose={onClose} onCreated={onClose} />
      );
    case 'remove':
      return <RemoveCalendarDialog calendar={request.calendar} onClose={onClose} />;
    case 'rename':
      return <RenameCalendarDialog calendar={request.calendar} onClose={onClose} />;
  }
}

/**
 * The shell of the three: what they ask, why the last try failed and the
 * two buttons. A failure that signing in again mends offers just that; the
 * change is then made with the same button as before.
 */
function ChangeDialog({
  accountId,
  change,
  children,
  confirmDisabled = false,
  confirmLabel,
  label,
  onClose,
  variant = 'primary',
}: {
  /** The Google account to sign in again when it has not allowed the change. */
  readonly accountId: string;
  /** Makes the change and closes the dialog; its rejection is shown here. */
  readonly change: () => Promise<void>;
  readonly children: ReactNode;
  readonly confirmDisabled?: boolean;
  readonly confirmLabel: string;
  readonly label: string;
  readonly onClose: () => void;
  readonly variant?: ButtonVariant;
}) {
  const { addAccount } = useBackendMutations();
  const email = useAccounts().find((account) => account.id === accountId)?.email;
  // `done` holds what went wrong, or null: signed in again, nothing said yet.
  const action = useAction<ReturnType<typeof calendarChangeFailure> | null>();
  // What the running action is, set by the run that starts.
  const [step, setStep] = useState<'change' | 'signIn'>('change');
  const failure = action.state.kind === 'done' ? action.state.value : null;
  const signingIn = action.busy && step === 'signIn';
  const confirm = () =>
    action.run(async () => {
      setStep('change');
      try {
        await change();
        return null;
      } catch (error) {
        return calendarChangeFailure(error);
      }
    });
  const signIn = () =>
    action.run(async () => {
      setStep('signIn');
      try {
        await addAccount(email === undefined ? {} : { loginHint: email });
        return null;
      } catch (error) {
        // Cancelled in the browser: what needed the sign-in still stands.
        return isSignInCancelled(error) ? failure : { message: errorMessage(error), signIn: true };
      }
    });
  // A change on its way to the provider cannot be called back, so the dialog
  // stays to say how it went; a sign-in the browser never answers can be left.
  const close = () => {
    if (signingIn) {
      void window.calendarBridge.authCancel();
    } else if (action.busy) {
      return;
    }
    onClose();
  };
  return (
    <Dialog label={label} onClose={close} panelClassName="w-96 rounded-xl bg-surface p-4">
      <form
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          void confirm();
        }}
      >
        <h3 className="font-medium break-words">{label}</h3>
        {children}
        {failure ? (
          <div className="mt-3 text-sm">
            <p className="text-danger select-text" data-testid="calendar-dialog-error">
              {failure.message}
            </p>
            {failure.signIn ? (
              <Button
                className="mt-2"
                data-testid="calendar-dialog-sign-in"
                onClick={() => void signIn()}
                size="sm"
              >
                Sign In Again…
              </Button>
            ) : null}
          </div>
        ) : null}
        {signingIn ? (
          <p className="mt-3 text-sm text-ink-secondary">Waiting for Google in your browser…</p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button
            autoFocus={variant === 'destructive'}
            disabled={action.busy && !signingIn}
            onClick={close}
          >
            Cancel
          </Button>
          <Button
            data-testid="calendar-dialog-confirm"
            disabled={confirmDisabled || action.busy}
            submit
            variant={variant}
          >
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function NewCalendarDialog({
  accountId,
  note,
  onClose,
  onCreated,
}: {
  /** The account it opens on; the first Google one without. */
  readonly accountId?: string;
  readonly note?: string;
  readonly onClose: () => void;
  readonly onCreated: (ref: MirrorCalendarRef) => void;
}) {
  const mutations = useBackendMutations();
  const accounts = googleAccountsForNewCalendar(useAccounts());
  const [title, setTitle] = useState('');
  const [where, setWhere] = useState(() =>
    accountId === undefined
      ? (accounts[0]?.id ?? 'apple')
      : accounts.some((account) => account.id === accountId)
        ? accountId
        : 'apple',
  );
  return (
    <ChangeDialog
      accountId={where}
      change={async () => {
        const name = title.trim();
        onCreated(
          await mutations.createCalendar({
            target:
              where === 'apple'
                ? { kind: 'apple', title: name }
                : { accountId: where, kind: 'google', title: name },
          }),
        );
      }}
      confirmDisabled={title.trim() === ''}
      confirmLabel="Create"
      label="New calendar"
      onClose={onClose}
    >
      {note === undefined ? null : <p className="mt-1 text-sm text-ink-secondary">{note}</p>}
      <label className={`${LABEL_CLASS} mt-3 block`}>
        Name
        <input
          autoFocus
          className={`${FIELD_CLASS} mt-1`}
          data-testid="new-calendar-title"
          onChange={(input) => setTitle(input.target.value)}
          value={title}
        />
      </label>
      <label className={`${LABEL_CLASS} mt-3 block`}>
        Where
        <select
          className={`${FIELD_CLASS} mt-1`}
          data-testid="new-calendar-where"
          onChange={(input) => setWhere(input.target.value)}
          value={where}
        >
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              Google · {account.email}
            </option>
          ))}
          <option value="apple">iCloud (Apple Calendar)</option>
        </select>
      </label>
    </ChangeDialog>
  );
}

function RenameCalendarDialog({
  calendar,
  onClose,
}: {
  readonly calendar: CalendarInfo;
  readonly onClose: () => void;
}) {
  const { renameCalendar } = useBackendMutations();
  const [title, setTitle] = useState(calendar.summary);
  return (
    <ChangeDialog
      accountId={calendar.accountId}
      change={async () => {
        await renameCalendar({ accountId: calendar.accountId, calendarId: calendar.id, title });
        onClose();
      }}
      confirmDisabled={title.trim() === '' || title.trim() === calendar.summary}
      confirmLabel="Rename"
      label="Rename calendar"
      onClose={onClose}
    >
      <label className={`${LABEL_CLASS} mt-3 block`}>
        Name
        <input
          autoFocus
          className={`${FIELD_CLASS} mt-1`}
          data-testid="rename-calendar-title"
          onChange={(input) => setTitle(input.target.value)}
          onFocus={(focusEvent) => focusEvent.target.select()}
          value={title}
        />
      </label>
      <p className="mt-2 text-xs text-ink-secondary">
        Everyone the calendar is shared with sees the new name.
      </p>
    </ChangeDialog>
  );
}

function RemoveCalendarDialog({
  calendar,
  onClose,
}: {
  readonly calendar: CalendarInfo;
  readonly onClose: () => void;
}) {
  const { removeCalendar } = useBackendMutations();
  const account = useAccounts().find((candidate) => candidate.id === calendar.accountId);
  const mirrors = useMirrors().map((view) => view.definition);
  const question = removeCalendarQuestion({
    account,
    calendar,
    mirrors,
    queue: usePendingOpsRead(),
  });
  const mode = calendar.removal;
  if (question === undefined || mode === undefined) {
    return null;
  }
  return (
    <ChangeDialog
      accountId={calendar.accountId}
      change={async () => {
        await removeCalendar({ accountId: calendar.accountId, calendarId: calendar.id, mode });
        onClose();
      }}
      // Only once the unsynced changes were counted.
      confirmDisabled={!question.canRemove}
      confirmLabel={question.confirmLabel}
      label={question.title}
      onClose={onClose}
      variant="destructive"
    >
      <p className="mt-1 text-sm text-ink-secondary" data-testid="remove-calendar-question">
        {question.message}
      </p>
    </ChangeDialog>
  );
}
