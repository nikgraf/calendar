import {
  addBirthdayReminder,
  type BirthdayPeople,
  type BirthdayReminder,
  firstFreeBirthdayLead,
  moveBirthdayReminder,
  removeBirthdayReminder,
} from '@calendar/core';

/** The iPhone's open reminder row, and whether its custom stepper shows though its lead is a named one. */
export interface OpenBirthdayRow {
  readonly custom: boolean;
  readonly leadDays: number;
}

/** What a person does to the iPhone's reminder rows. */
export type BirthdayRowsEvent =
  | { readonly kind: 'added' }
  /** The Custom chip of the open row. */
  | { readonly kind: 'custom' }
  /** A lead chip (`custom` false) or the stepper (`custom` true) of the row at `from`. */
  | {
      readonly custom: boolean;
      readonly from: number;
      readonly kind: 'moved';
      readonly to: number;
    }
  | { readonly kind: 'removed'; readonly leadDays: number }
  | { readonly kind: 'tapped'; readonly leadDays: number };

/** The row open after an event, and the list to save when the event changed it. */
export interface BirthdayRowsStep {
  readonly open: OpenBirthdayRow | null;
  readonly save?: ReadonlyArray<BirthdayReminder>;
}

/**
 * The lead whose editor is open, once the list changed: none when no
 * reminder has it any more (a save that failed, the defaults handed
 * back, a reset in the other window). A reminder that lands on that lead
 * later is not the one that was open.
 */
export const listedBirthdayLead = <A extends { readonly leadDays: number }>(
  open: A | null,
  reminders: ReadonlyArray<BirthdayReminder>,
): A | null =>
  open && reminders.some((reminder) => reminder.leadDays === open.leadDays) ? open : null;

/**
 * One step of the iPhone's reminder rows. A tap opens a row or closes
 * the open one. A chip or the stepper moves the row and keeps it open;
 * the chip of the lead it has saves nothing (for a person on the general
 * reminders, a save would make the list their own). Deleting a row
 * closes it, and leaves another row open. A new reminder opens.
 */
export const stepBirthdayRows = (
  open: OpenBirthdayRow | null,
  reminders: ReadonlyArray<BirthdayReminder>,
  event: BirthdayRowsEvent,
): BirthdayRowsStep => {
  switch (event.kind) {
    case 'added': {
      const free = firstFreeBirthdayLead(reminders);
      return free === undefined
        ? { open }
        : { open: { custom: false, leadDays: free }, save: addBirthdayReminder(reminders, free) };
    }
    case 'custom':
      return { open: open && { ...open, custom: true } };
    case 'moved': {
      const save = moveBirthdayReminder(reminders, event.from, event.to);
      if (save) {
        return { open: { custom: event.custom, leadDays: event.to }, save };
      }
      return {
        open: event.to === event.from ? { custom: event.custom, leadDays: event.to } : open,
      };
    }
    case 'removed':
      return {
        open: open?.leadDays === event.leadDays ? null : open,
        save: removeBirthdayReminder(reminders, event.leadDays),
      };
    case 'tapped':
      return {
        open:
          open?.leadDays === event.leadDays ? null : { custom: false, leadDays: event.leadDays },
      };
  }
};

/** What the Mac's birthday pane shows beside its list. */
export type BirthdayPaneSelection<Person> =
  | { readonly kind: 'everyone' }
  | { readonly kind: 'person'; readonly person: Person }
  /** A contact with no birthday, by its id. */
  | { readonly id: string; readonly kind: 'without' };

/**
 * The selection once the contacts were read again: a contact that gained
 * a birthday, or left the address book, is no longer among those without
 * one, and the pane goes back to everyone (the same object otherwise, so
 * a render can tell). Kept while the contacts are still being read.
 */
export const settledBirthdaySelection = <Person>(
  selection: BirthdayPaneSelection<Person>,
  people: BirthdayPeople | null,
): BirthdayPaneSelection<Person> =>
  selection.kind === 'without' &&
  people !== null &&
  !people.without.some((contact) => contact.id === selection.id)
    ? { kind: 'everyone' }
    : selection;
