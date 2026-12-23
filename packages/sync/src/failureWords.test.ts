import { AppleCalendarAccessError, AppleCalendarRequestError } from '@calendar/apple-calendar';
import { ContactsAccessError } from '@calendar/contacts';
import { errorMessage, mapToBackendError } from '@calendar/core';
import {
  ApiUnavailableError,
  ConflictError,
  NotFoundError,
  RateLimitedError,
  ReauthRequiredError,
  SyncTokenExpiredError,
} from '@calendar/google';
import { RemindersAccessError, RemindersRequestError } from '@calendar/reminders';
import { Effect } from 'effect';
import { SqlError, UnknownError } from 'effect/sql/SqlError';
import { describe, expect, it } from 'vite-plus/test';
import {
  CalendarNotWritableError,
  EventNotFoundError,
  InvalidColorError,
  NotAttendeeError,
  NotOrganizerError,
  RecurringAllDayMoveError,
  RecurringEditUnsupportedError,
  TaskListNotFoundError,
  TaskNotFoundError,
  UnsupportedForProviderError,
} from './mutationTypes.ts';

// What a person reads when the backend refuses, all the way: the error the
// mutation fails with, the message it crosses to the screen with, and the
// line the screen makes of it. No error's name is in any of it; the name
// is in `tag`, for code.
const shown = async <E>(error: E) => {
  const wire = await Effect.runPromise(Effect.flip(mapToBackendError(Effect.fail(error))));
  return { tag: wire.tag, text: errorMessage(wire) };
};

const ids = { eventId: 'evt-1' };
/** What both clients make of a first call right after the permission was given. */
const LAGGING = 'accessDenied: notDetermined (the system has not recorded the granted access yet)';
const unsupported = (field: string, provider: 'apple' | 'google') =>
  UnsupportedForProviderError.make({ field, provider });

describe('what a refused change says', () => {
  it.each([
    [EventNotFoundError.make(ids), 'This event can no longer be found.'],
    [
      RecurringEditUnsupportedError.make(ids),
      "This change doesn't fit how the event repeats. Open the event again, then try once more.",
    ],
    [
      RecurringAllDayMoveError.make(ids),
      'An all-day repeating event moves one occurrence at a time: choose “This event”.',
    ],
    [NotAttendeeError.make(ids), "You aren't on this event's guest list."],
    [NotOrganizerError.make(ids), 'Only the organizer can move or convert this event.'],
    [InvalidColorError.make({ colorHex: '#nope' }), "This color can't be used."],
    [TaskNotFoundError.make({ taskId: 'task-1' }), 'This to-do can no longer be found.'],
    [TaskListNotFoundError.make({ taskListId: 'list-1' }), 'This list can no longer be found.'],
    [
      CalendarNotWritableError.make({ calendarId: 'cal-1' }),
      "You can't add or change events in this calendar.",
    ],
    [
      AppleCalendarAccessError.make({ authorization: 'denied' }),
      'Solunivo has no access to Apple Calendar. Allow it under Privacy & Security in the system settings.',
    ],
    [
      RemindersAccessError.make({ authorization: 'denied' }),
      'Solunivo has no access to Reminders. Allow it under Privacy & Security in the system settings.',
    ],
    [
      ContactsAccessError.make({ authorization: 'denied' }),
      'Solunivo has no access to Contacts. Allow it under Privacy & Security in the system settings.',
    ],
    [
      AppleCalendarRequestError.make({ answer: 'notFound: event ek-1', method: 'update' }),
      'This event can no longer be found.',
    ],
    [
      AppleCalendarRequestError.make({ answer: LAGGING, method: 'eventsInRange' }),
      "Apple hasn't recorded the access you just gave. Try again in a moment.",
    ],
    [
      RemindersRequestError.make({ answer: 'notFound: rem-1', method: 'update' }),
      'This reminder can no longer be found.',
    ],
    [
      RemindersRequestError.make({ answer: LAGGING, method: 'update' }),
      "Apple hasn't recorded the access you just gave. Try again in a moment.",
    ],
    [ApiUnavailableError.make({ cause: 'reset' }), "Solunivo couldn't reach Google."],
    [
      ApiUnavailableError.make({ cause: 'http 503', status: 503 }),
      "Google isn't working right now (503).",
    ],
    [RateLimitedError.make({}), 'Google asked Solunivo to wait before its next request.'],
    [
      ReauthRequiredError.make({ accountId: 'acc-1' }),
      'This Google account is signed out. Sign in again in Settings.',
    ],
    [
      ConflictError.make({ calendarId: 'cal-1', eventId: 'evt-1' }),
      'This was changed on Google in the meantime.',
    ],
    [NotFoundError.make({ resource: 'evt-1' }), "Google can't find this item."],
    [
      SyncTokenExpiredError.make({ calendarId: 'cal-1' }),
      'Google no longer has what Solunivo asked for.',
    ],
  ])('%s', async (error, text) => {
    expect(await shown(error)).toEqual({ tag: error._tag, text });
  });

  it.each([
    ['attendees', 'apple', "Apple can't store guests."],
    ['reminders.email', 'apple', "Apple can't store email notifications."],
    ['recurrence (BYSETPOS, COUNT)', 'apple', "Apple can't store this repeat rule."],
    ['recurrence', 'google', "Google can't store this repeat rule."],
    ['visibility', 'apple', "Apple can't store the “Private” mark."],
    ['priority', 'google', "Google can't store a priority."],
    ['something new', 'google', "Google can't store this change."],
  ] as const)('names the field %s the %s provider cannot hold', async (field, provider, text) => {
    expect(await shown(unsupported(field, provider))).toEqual({
      tag: 'UnsupportedForProviderError',
      text,
    });
  });

  it('keeps the name of a failure nobody worded out of it', async () => {
    const locked = SqlError.make({
      reason: UnknownError.make({
        cause: new Error('SQLITE_BUSY'),
        message: 'database is locked',
        operation: 'execute',
      }),
    });
    expect(await shown(locked)).toEqual({ tag: 'SqlError', text: 'database is locked' });
    expect(await shown(new TypeError('boom'))).toEqual({ tag: 'UnknownError', text: 'boom' });
  });
});
