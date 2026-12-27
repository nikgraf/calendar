import type { CalendarInfo } from '@calendar/core';
import { Popover } from '../ui/Popover.tsx';
import type { PopoverAnchor } from '../ui/popoverPlacement.ts';
import type { CalendarDialogRequest } from './CalendarDialogs.tsx';

/** Where a calendar's menu is open. */
export interface CalendarMenuAt {
  readonly anchor: PopoverAnchor;
  readonly calendar: CalendarInfo;
}

/**
 * What can be done with a calendar: rename and delete one's own,
 * unsubscribe from someone else's, and nothing of either for one the
 * provider keeps as it is. `offerNew` adds New Calendar… (the sidebar's
 * right click; Settings has a button for it).
 */
export function CalendarMenu({
  align = 'start',
  at,
  offerNew = false,
  onChoose,
  onClose,
}: {
  readonly align?: 'end' | 'start';
  readonly at: CalendarMenuAt | null;
  readonly offerNew?: boolean;
  readonly onChoose: (request: CalendarDialogRequest) => void;
  readonly onClose: () => void;
}) {
  if (at === null) {
    return null;
  }
  const { calendar } = at;
  const row = (label: string, testId: string, request: CalendarDialogRequest, tone = '') => (
    // A row of a menu, not a button on a surface: it has no face.
    <button
      className={`flex h-7 w-full items-center rounded-control px-2.5 text-left text-xs font-medium hover:bg-fill ${tone}`}
      data-testid={testId}
      onClick={() => {
        onClose();
        onChoose(request);
      }}
      type="button"
    >
      {label}
    </button>
  );
  return (
    <Popover
      align={align}
      anchor={at.anchor}
      className="w-48"
      closeLabel="Close menu"
      label={`${calendar.summary}: options`}
      onClose={onClose}
    >
      {calendar.removal === 'delete'
        ? row('Rename…', 'calendar-menu-rename', { calendar, kind: 'rename' })
        : null}
      {calendar.removal === undefined
        ? null
        : row(
            calendar.removal === 'delete' ? 'Delete…' : 'Unsubscribe…',
            'calendar-menu-remove',
            { calendar, kind: 'remove' },
            'text-danger',
          )}
      {offerNew ? (
        <>
          {calendar.removal === undefined ? null : (
            <div aria-hidden className="my-1 border-t border-hairline" />
          )}
          {row('New Calendar…', 'calendar-menu-new', {
            accountId: calendar.accountId,
            kind: 'new',
          })}
        </>
      ) : null}
    </Popover>
  );
}
