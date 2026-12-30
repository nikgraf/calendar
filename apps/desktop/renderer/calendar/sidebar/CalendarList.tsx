import {
  useAction,
  useBackendMutations,
  useGuardedMutations,
  useTaskLists,
} from '@calendar/app-state';
import {
  type Account,
  type CalendarInfo,
  contrastingTextColor,
  isAppleCalendarAccount,
  isAppleRemindersAccount,
  type TaskListInfo,
} from '@calendar/core';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDialog, type CalendarDialogRequest } from '../../calendars/CalendarDialogs.tsx';
import { CalendarMenu, type CalendarMenuAt } from '../../calendars/CalendarMenu.tsx';
import { CONTROL_CLASS } from '../../ui/buttonStyles.ts';

/**
 * A connect action under the lists: a button at the row-action size whose
 * label may wrap, since the sidebar is narrower than the longest one.
 */
const connectButton = `mx-2 mt-1 block rounded-md px-2 py-1 text-left text-xs font-medium text-ink disabled:opacity-50 ${CONTROL_CLASS}`;

/**
 * Connect Apple Calendar or Apple Reminders, shown while it is not
 * connected, with why the last try did not work under it. Each has its own
 * message: trying one takes nothing away from the other, and connected,
 * from here or from Settings, it goes with its button.
 */
function ConnectApple({ what }: { readonly what: 'calendar' | 'reminders' }) {
  // Raw, not guarded: a refused grant resolves (granted: false) rather than
  // rejecting, and the user needs to hear about it.
  const { connectAppleCalendar, connectReminders } = useBackendMutations();
  const ask = useAction();
  const connect = () =>
    ask.run(async () => {
      const { granted } = await (what === 'calendar' ? connectAppleCalendar : connectReminders)(
        undefined,
      );
      if (!granted) {
        throw new Error(
          what === 'calendar'
            ? 'Calendar access was not granted — allow it in System Settings › Privacy & Security › Calendars.'
            : 'Reminders access was not granted — allow it in System Settings › Privacy & Security › Reminders.',
        );
      }
    });
  return (
    <>
      <button
        className={connectButton}
        disabled={ask.busy}
        onClick={() => void connect()}
        type="button"
      >
        Connect Apple {what === 'calendar' ? 'Calendar' : 'Reminders'}
      </button>
      {ask.error === null ? null : <p className="px-2 py-1 text-xs text-warning">{ask.error}</p>}
    </>
  );
}

/**
 * The sidebar's calendars and task lists, per account (Apple calendars
 * per EventKit source): a click anywhere on a row shows or hides it, a
 * right click renames or removes a calendar or makes a new one. A
 * calendar's color changes in Settings › Accounts, never here, so the
 * swatch is only ever a checkbox. Connect and re-sign-in actions sit with
 * the account they concern.
 */
export function CalendarList({
  accounts,
  calendars,
}: {
  accounts: ReadonlyArray<Account>;
  calendars: ReadonlyArray<CalendarInfo>;
}) {
  const { addAccount, setCalendarVisible, setTaskListVisible } = useGuardedMutations();
  const [menu, setMenu] = useState<CalendarMenuAt | null>(null);
  const [dialog, setDialog] = useState<CalendarDialogRequest | null>(null);
  const taskLists = useTaskLists();

  const toggle = (calendar: CalendarInfo) =>
    void setCalendarVisible({
      accountId: calendar.accountId,
      calendarId: calendar.id,
      isVisible: !calendar.isVisible,
    });
  const toggleList = (list: TaskListInfo) =>
    void setTaskListVisible({
      accountId: list.accountId,
      isVisible: !list.isVisible,
      taskListId: list.id,
    });

  /** As in Settings: a signed-out account takes no new calendar. */
  const canMakeIn = (accountId: string): boolean =>
    accounts.some((account) => account.id === accountId && account.status === 'ok');

  const calendarRow = (calendar: CalendarInfo) => (
    <button
      aria-pressed={calendar.isVisible}
      className="flex h-6.5 w-full items-center gap-2 rounded-control px-2 text-left text-sm hover:bg-fill"
      data-testid={`sidebar-calendar-${calendar.id}`}
      key={calendar.id}
      onClick={() => toggle(calendar)}
      onContextMenu={(menuEvent) => {
        menuEvent.preventDefault();
        // Signed out, and not one to delete: nothing to offer.
        if (calendar.removal === undefined && !canMakeIn(calendar.accountId)) {
          return;
        }
        setMenu({ anchor: { x: menuEvent.clientX, y: menuEvent.clientY }, calendar });
      }}
      type="button"
    >
      {/* A checkbox in the calendar's color: square, so it never reads as a task's round check. */}
      <span
        aria-hidden
        className="flex size-3.5 shrink-0 items-center justify-center rounded"
        style={{
          backgroundColor: calendar.isVisible ? calendar.colorHex : 'transparent',
          border: `2px solid ${calendar.colorHex}`,
        }}
      >
        {calendar.isVisible ? (
          <svg
            className="size-full"
            fill="none"
            stroke={contrastingTextColor(calendar.colorHex)}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2.6}
            viewBox="0 0 16 16"
          >
            <path d="M2.5 8.5 6 12l7.5-8" />
          </svg>
        ) : null}
      </span>
      <span className={`block truncate ${calendar.isVisible ? '' : 'text-ink-secondary'}`}>
        {calendar.summary}
      </span>
    </button>
  );

  /** Apple Calendar lists its calendars per EventKit source (iCloud, On My Mac…). */
  const appleSources = (accountCalendars: ReadonlyArray<CalendarInfo>) => {
    const sources = new Map<string, Array<CalendarInfo>>();
    for (const calendar of accountCalendars) {
      const source = calendar.sourceTitle || 'On My Mac';
      sources.set(source, [...(sources.get(source) ?? []), calendar]);
    }
    return [...sources].map(([source, entries]) => (
      <div data-testid={`calendar-source-${source}`} key={source}>
        <p className="px-2 pt-1 text-[11px] text-ink-secondary">{source}</p>
        {entries.map(calendarRow)}
      </div>
    ));
  };

  const listRow = (list: TaskListInfo) => (
    <button
      aria-pressed={list.isVisible}
      className="flex h-6.5 w-full items-center gap-2 rounded-control px-2 text-left text-sm hover:bg-fill"
      data-testid={`sidebar-list-${list.id}`}
      key={list.id}
      onClick={() => toggleList(list)}
      type="button"
    >
      <span
        aria-hidden
        className="size-3.5 shrink-0 rounded-full"
        style={{
          backgroundColor: list.isVisible
            ? (list.colorHex ?? 'var(--border-strong)')
            : 'transparent',
          border: `2px solid ${list.colorHex ?? 'var(--border-strong)'}`,
        }}
      />
      <span className={`block truncate ${list.isVisible ? '' : 'text-ink-secondary'}`}>
        {list.title}
      </span>
    </button>
  );

  const lists = (account: Account) => taskLists.filter((list) => list.accountId === account.id);

  return (
    <nav aria-label="Calendars and task lists" className="min-h-0 flex-1 overflow-y-auto px-2">
      {accounts.map((account) => (
        <section className="mb-3" key={account.id}>
          <p className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-ink-secondary">
            <span className="min-w-0 truncate select-text">
              {isAppleRemindersAccount(account)
                ? 'Apple Reminders'
                : isAppleCalendarAccount(account)
                  ? 'Apple Calendar'
                  : account.email}
            </span>
            {account.status === 'reauth_required' ? (
              <span className="shrink-0 text-warning">
                {account.provider === 'apple' ? '— access off' : '— sign in again'}
              </span>
            ) : null}
          </p>
          {isAppleCalendarAccount(account)
            ? appleSources(calendars.filter((calendar) => calendar.accountId === account.id))
            : calendars.filter((calendar) => calendar.accountId === account.id).map(calendarRow)}
          {lists(account).length > 0 ? (
            <div className={isAppleRemindersAccount(account) ? '' : 'mt-1'}>
              {lists(account).map(listRow)}
            </div>
          ) : null}
          {account.provider === 'apple' && account.status === 'reauth_required' ? (
            <p className="px-2 py-1 text-xs text-ink-secondary">
              Allow {isAppleCalendarAccount(account) ? 'Calendars' : 'Reminders'} in System Settings
              › Privacy & Security — it reconnects on its own.
            </p>
          ) : null}
          {account.tasksEnabled || account.provider !== 'google' ? null : (
            // Tasks left out at sign-in: re-running sign-in re-consents and
            // upgrades the account in place.
            <button
              className={connectButton}
              onClick={() => void addAccount({ loginHint: account.email, tasks: true })}
              type="button"
            >
              Connect Google Tasks — sign in again
            </button>
          )}
        </section>
      ))}
      {accounts.length === 0 ? (
        <p className="px-2 py-4 text-sm text-ink-secondary">No accounts connected.</p>
      ) : null}
      {accounts.some(isAppleCalendarAccount) ? null : <ConnectApple what="calendar" />}
      {accounts.some(isAppleRemindersAccount) ? null : <ConnectApple what="reminders" />}
      <CalendarMenu
        at={menu}
        offerNew={menu !== null && canMakeIn(menu.calendar.accountId)}
        onChoose={setDialog}
        onClose={() => setMenu(null)}
      />
      {/* On the body: the sliding sidebar would keep it under the calendar. */}
      {dialog
        ? createPortal(
            <CalendarDialog onClose={() => setDialog(null)} request={dialog} />,
            document.body,
          )
        : null}
    </nav>
  );
}
