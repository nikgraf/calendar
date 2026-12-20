import {
  contactsStatusCopy,
  useAccounts,
  useAction,
  useBackendMutations,
  useLessonTried,
  useLoaded,
} from '@calendar/app-state';
import { Button } from './ui/Button.tsx';
import { LoadFailed } from './ui/LoadFailed.tsx';

const SETTINGS_PATH = 'System Settings › Privacy & Security';

/**
 * Contacts permission state + the ask, mirroring RemindersSection. The
 * status is a window-level concern (desktop RPC); the ask goes through
 * the `connectContacts` rpc so the typeahead cache loads right after a
 * grant. Google contacts need no prompt, only the re-consented scopes.
 */
export function ContactsSection() {
  const { error, reload, value: status } = useLoaded(() => window.calendarBridge.contactsStatus());
  const ask = useAction();
  const { connectContacts } = useBackendMutations();
  const tried = useLessonTried();
  const accounts = useAccounts();
  const googleWithout = accounts.filter(
    (account) => account.provider === 'google' && !account.contactsEnabled,
  );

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
      {googleWithout.length > 0 ? (
        <p className="mt-1 text-xs text-ink-secondary">
          Google contacts are not enabled for {googleWithout.map((a) => a.email).join(', ')} —
          re-run “Add Google Account” to grant the contacts scopes.
        </p>
      ) : null}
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
