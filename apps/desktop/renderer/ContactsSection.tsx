import {
  contactsStatusCopy,
  useAccounts,
  useAction,
  useBackendMutations,
  useLessonTried,
  useLoaded,
} from '@calendar/app-state';
import { isSignInCancelled } from '@calendar/core';
import { Button } from './ui/Button.tsx';
import { LoadFailed } from './ui/LoadFailed.tsx';

const SETTINGS_PATH = 'System Settings › Privacy & Security';

/**
 * Contacts permission state + the ask, mirroring RemindersSection. The
 * status is a window-level concern (desktop RPC); the ask goes through
 * the `connectContacts` rpc so the typeahead cache loads right after a
 * grant. Google contacts need no prompt, only their scopes: an account
 * signed in without them (the setup's Contacts box unticked, or unticked
 * on Google's own screen) signs in once more from here.
 */
export function ContactsSection() {
  const { error, reload, value: status } = useLoaded(() => window.calendarBridge.contactsStatus());
  const ask = useAction();
  const allow = useAction();
  const { addAccount, connectContacts } = useBackendMutations();
  const tried = useLessonTried();
  const accounts = useAccounts();
  // An account that is not signed in has its own "Sign in" under Accounts.
  const googleWithout = accounts.filter(
    (account) =>
      account.provider === 'google' && account.status === 'ok' && !account.contactsEnabled,
  );

  const allowGoogle = (email: string) =>
    allow.run(async () => {
      try {
        // Only a grant is a try: Google's own page can leave Contacts unticked.
        if ((await addAccount({ contacts: true, loginHint: email })).contactsEnabled) {
          tried();
        }
      } catch (error) {
        // Cancelled in the browser or here: nothing went wrong.
        if (!isSignInCancelled(error)) {
          throw error;
        }
      }
    });

  const connect = () =>
    ask.run(async () => {
      try {
        // Only a grant is a try; a refusal leaves a lesson open.
        if ((await connectContacts(undefined)).granted) {
          tried();
        }
      } finally {
        await reload();
      }
    });

  if (status === null && error === null) {
    return null;
  }
  return (
    <section className="rounded-popover bg-surface-subtle p-4">
      <h2 className="font-medium">Contacts</h2>
      {status === null ? null : (
        <p className="mt-1 text-sm text-ink-secondary">
          {contactsStatusCopy(status, SETTINGS_PATH)}
        </p>
      )}
      {googleWithout.map((account) => (
        <div
          className="mt-2 flex items-center justify-between gap-3"
          data-testid={`contacts-google-${account.id}`}
          key={account.id}
        >
          <p className="min-w-0 text-sm break-words text-ink-secondary">
            {account.email} has not allowed Google Contacts. Sign in once more for guest suggestions
            and birthdays from it.
          </p>
          <Button
            data-testid={`contacts-allow-google-${account.id}`}
            disabled={allow.busy}
            onClick={() => void allowGoogle(account.email)}
            size="sm"
          >
            Allow…
          </Button>
        </div>
      ))}
      {allow.busy ? (
        <div className="mt-2 flex items-center justify-between gap-3 text-sm text-ink-secondary">
          Waiting for Google in your browser…
          <Button onClick={() => void window.calendarBridge.authCancel()} size="sm">
            Cancel
          </Button>
        </div>
      ) : null}
      {allow.error === null ? null : (
        <p className="mt-2 text-sm text-danger" data-testid="contacts-google-error" role="alert">
          {allow.error}
        </p>
      )}
      {ask.error === null ? null : (
        <p className="mt-2 text-sm text-danger" data-testid="contacts-error" role="alert">
          {ask.error}
        </p>
      )}
      {error === null ? null : (
        <LoadFailed error={error} onRetry={reload} testId="contacts-status-failed" />
      )}
      {status === 'notDetermined' || status === 'denied' ? (
        <Button
          className="mt-3"
          data-testid="contacts-allow"
          disabled={ask.busy}
          onClick={() => void connect()}
          variant="primary"
        >
          {status === 'denied' ? 'Check again' : 'Allow access to Contacts'}
        </Button>
      ) : null}
    </section>
  );
}
