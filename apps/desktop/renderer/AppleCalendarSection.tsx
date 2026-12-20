import {
  appleCalendarStatusCopy,
  errorMessage,
  useAccounts,
  useBackendMutations,
  useCalendars,
  useLoaded,
} from '@calendar/app-state';
import { isAppleCalendarAccount } from '@calendar/core';
import { useState } from 'react';
import { Button } from './ui/Button.tsx';
import { LoadFailed } from './ui/LoadFailed.tsx';

const SETTINGS_PATH = 'System Settings › Privacy & Security';

/**
 * Calendar-app permission state + the connect action, like Reminders: the
 * permission *status* comes over desktop RPC; connecting goes through the
 * `connectAppleCalendar` rpc so the account row and the first calendar
 * mirror happen too. Calendars come from the same atoms the sidebar uses.
 */
export function AppleCalendarSection() {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { connectAppleCalendar } = useBackendMutations();
  const accounts = useAccounts();
  const calendars = useCalendars();
  const apple = accounts.find(isAppleCalendarAccount);
  const lists = apple ? calendars.filter((calendar) => calendar.accountId === apple.id) : [];

  const {
    error,
    reload,
    value: status,
  } = useLoaded(() => window.calendarBridge.appleCalendarStatus(), { again: apple?.status });

  const connect = async () => {
    setBusy(true);
    setNote(null);
    try {
      const result = await connectAppleCalendar(undefined);
      await reload();
      if (!result.granted) {
        setNote(
          'Calendar access was not granted. Allow it under System Settings › Privacy & Security › Calendars, then try again.',
        );
      }
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (status === null && error === null) {
    return null;
  }
  const connected = apple?.status === 'ok';
  const line = connected
    ? 'Connected.'
    : status === null
      ? null
      : appleCalendarStatusCopy(status, SETTINGS_PATH);
  return (
    <section className="rounded-popover bg-surface-subtle p-4">
      <h2 className="font-medium">Apple Calendar</h2>
      {line === null ? null : <p className="mt-1 text-sm text-ink-secondary">{line}</p>}
      {connected ? (
        <p className="mt-1 text-xs text-ink-secondary">
          {lists.length} calendar{lists.length === 1 ? '' : 's'}
          {lists.length > 0 ? `: ${lists.map((calendar) => calendar.summary).join(', ')}` : ''}
        </p>
      ) : null}
      {note ? <p className="mt-2 text-sm text-danger">{note}</p> : null}
      {error === null ? null : (
        <LoadFailed error={error} onRetry={reload} testId="apple-calendar-status-failed" />
      )}
      {!connected && status !== null && status !== 'unavailable' && status !== 'restricted' ? (
        <Button className="mt-3" disabled={busy} onClick={() => void connect()} variant="primary">
          {status === 'fullAccess' ? 'Connect Apple Calendar' : 'Allow access to Calendars'}
        </Button>
      ) : null}
    </section>
  );
}
