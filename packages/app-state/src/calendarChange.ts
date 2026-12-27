import {
  type Account,
  BackendError,
  type CalendarInfo,
  type MirrorDefinition,
  mirrorRefKey,
  type PendingOpSummary,
  portableCalendarRef,
} from '@calendar/core';
import { Schema } from 'effect';
import { errorMessage } from './action.ts';

/**
 * Creating, renaming and removing calendars, as both apps' Settings (and
 * the Mac's sidebar) put it to the person.
 */

/**
 * Why a change of a calendar did not happen. `signIn`: the account has not
 * allowed it, and signing in again is what helps, so that is offered.
 */
export const calendarChangeFailure = (
  error: unknown,
): { readonly message: string; readonly signIn: boolean } => ({
  message: errorMessage(error),
  signIn: Schema.is(BackendError)(error) && error.tag === 'needsSignIn',
});

const count = (changes: number): string =>
  changes === 0
    ? ''
    : changes === 1
      ? ' 1 change has not reached Google yet and will be lost.'
      : ` ${String(changes)} changes have not reached Google yet and will be lost.`;

const mirrorsLine = (names: ReadonlyArray<string>): string => {
  if (names.length === 0) {
    return '';
  }
  const quoted = names.map((name) => `“${name}”`).join(', ');
  return names.length === 1
    ? ` The mirror ${quoted} uses it and will stop copying.`
    : ` The mirrors ${quoted} use it and will stop copying.`;
};

export interface RemoveCalendarQuestion {
  readonly canRemove: boolean;
  readonly confirmLabel: string;
  readonly message: string;
  readonly title: string;
}

/**
 * What deleting a calendar of one's own, or unsubscribing from someone
 * else's, asks first; undefined for a calendar that can do neither. Until
 * the queue was read, what would be lost is unknown and `canRemove` stays
 * false. Apple's changes are never queued, so there it does not wait.
 */
export const removeCalendarQuestion = ({
  account,
  calendar,
  mirrors,
  queue,
}: {
  readonly account: Account | undefined;
  readonly calendar: CalendarInfo;
  readonly mirrors: ReadonlyArray<Pick<MirrorDefinition, 'destination' | 'name' | 'sources'>>;
  readonly queue:
    | ReadonlyArray<Pick<PendingOpSummary, 'accountId' | 'calendarId'>>
    | 'failed'
    | 'loading';
}): RemoveCalendarQuestion | undefined => {
  if (calendar.removal === undefined) {
    return undefined;
  }
  const deletes = calendar.removal === 'delete';
  const labels = {
    confirmLabel: deletes ? 'Delete Calendar' : 'Unsubscribe',
    title: deletes ? `Delete “${calendar.summary}”?` : `Unsubscribe from “${calendar.summary}”?`,
  };
  const apple = calendar.provider === 'apple';
  if (!apple && queue === 'loading') {
    return {
      ...labels,
      canRemove: false,
      message: 'Checking for changes that have not reached Google yet…',
    };
  }
  if (!apple && queue === 'failed') {
    return {
      ...labels,
      canRemove: false,
      message:
        'Solunivo could not check for changes that have not reached Google yet, so they could be lost. Try again in a moment.',
    };
  }
  const unsynced =
    typeof queue === 'string'
      ? 0
      : queue.filter((op) => op.accountId === calendar.accountId && op.calendarId === calendar.id)
          .length;
  const ref = account === undefined ? undefined : portableCalendarRef(calendar, account);
  const key = ref === undefined ? undefined : mirrorRefKey(ref);
  const using = mirrors
    .filter((mirror) =>
      [mirror.destination, ...mirror.sources].some((other) => mirrorRefKey(other) === key),
    )
    .map((mirror) => mirror.name);
  const what = deletes
    ? 'This permanently deletes the calendar and every event in it, for you and everyone it is shared with. It cannot be undone.'
    : 'The calendar and its events leave this account on all your devices. They stay for everyone else.';
  return {
    ...labels,
    canRemove: true,
    message: `${what}${count(unsynced)}${mirrorsLine(using)}`,
  };
};
