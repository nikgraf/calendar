import { useAction, useBackendMutations } from '@calendar/app-state';
import { type Account, isAppleCalendarAccount } from '@calendar/core';
import { ActionRow } from '../GroupedList.tsx';
import { askCalendarName, showCalendarFailure } from './calendarAlerts.ts';
import { useSettingsConnections } from './SettingsContext.tsx';

/** The last row of an account's calendars: asks for a name and makes one there. */
export function NewCalendarRow({ account }: { account: Account }) {
  const { createCalendar } = useBackendMutations();
  const { addAccount } = useSettingsConnections();
  const creating = useAction();
  const create = (title: string) =>
    void creating.run(async () => {
      try {
        await createCalendar({
          target: isAppleCalendarAccount(account)
            ? { kind: 'apple', title }
            : { accountId: account.id, kind: 'google', title },
        });
      } catch (error) {
        showCalendarFailure(
          'Calendar Not Created',
          error,
          () => void addAccount({ loginHint: account.email }),
        );
      }
    });
  return (
    <ActionRow
      disabled={creating.busy}
      onPress={() =>
        askCalendarName({ confirmLabel: 'Create', onName: create, title: 'New Calendar' })
      }
      testID={`new-calendar-${account.id}`}
      title={creating.busy ? 'Creating…' : 'New Calendar…'}
    />
  );
}
