import type { CalendarInfo } from '@calendar/core';
import { CalendarRepo } from '@calendar/db';
import { expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe } from 'vite-plus/test';
import { removeCalendar, renameCalendar } from '../calendarManagement.ts';
import { createCalendar } from '../newCalendar.ts';
import { LIVE_ACCOUNT_ID, scratchName } from '../testing/liveGoogle.ts';
import { bootstrap, drain, googleScenario, httpStatus } from './support.ts';

/**
 * Making, coloring, renaming and removing calendars as the app does it,
 * with the scopes the app asks for.
 */

const scenario = googleScenario();
const { config } = scenario;
/** A public calendar of Google's, which no account owns and the app did not make. */
const HOLIDAYS = 'en.is#holiday@group.v.calendar.google.com';

const find = (id: string) =>
  Effect.map(
    Effect.flatMap(CalendarRepo, (repo) => repo.list(LIVE_ACCOUNT_ID)),
    (calendars): CalendarInfo | undefined => calendars.find((entry) => entry.id === id),
  );

describe('Google: managing calendars', () => {
  it.live('makes a calendar, colors, renames and deletes it', () =>
    Effect.gen(function* () {
      const { engine, mutations, otherDevice: google } = yield* bootstrap(config);
      const made = yield* createCalendar({
        accountId: LIVE_ACCOUNT_ID,
        kind: 'google',
        title: scratchName(config, 'manage'),
      });
      const target = { accountId: LIVE_ACCOUNT_ID, calendarId: made.calendarId };
      yield* Effect.gen(function* () {
        expect((yield* find(target.calendarId))?.removal).toBe('delete');
        yield* mutations.setCalendarColor({ ...target, colorHex: '#16a765' });
        yield* drain(mutations);
        const title = scratchName(config, 'renamed');
        yield* renameCalendar({ ...target, title });
        const entry = yield* google.getCalendarListEntry(target.calendarId);
        expect(entry.backgroundColor).toBe('#16a765');
        expect(entry.summary).toBe(title);

        yield* removeCalendar({ ...target, mode: 'delete' });
        // Google's list may go on naming it: the app leaves it out.
        yield* engine.syncAll;
        expect(yield* find(target.calendarId)).toBeUndefined();
        const gone = yield* Effect.flip(google.getCalendarListEntry(target.calendarId));
        expect(gone._tag === 'OtherDeviceError' ? httpStatus(gone) : 0).toBe(404);
      }).pipe(Effect.ensuring(Effect.ignore(google.deleteCalendar(target.calendarId))));
    }).pipe(Effect.provide(scenario.engine)),
  );

  // The fake has no public calendars to subscribe to.
  it.live.skipIf(scenario.kind === 'fake')(
    'colors a calendar the app did not make, and unsubscribes from it',
    () =>
      Effect.gen(function* () {
        const { engine, mutations, otherDevice: google } = yield* bootstrap(config);
        const target = { accountId: LIVE_ACCOUNT_ID, calendarId: HOLIDAYS };
        yield* google.subscribeCalendar(HOLIDAYS);
        yield* Effect.gen(function* () {
          yield* engine.syncAll;
          expect((yield* find(HOLIDAYS))?.removal).toBe('unsubscribe');
          yield* mutations.setCalendarColor({ ...target, colorHex: '#cd74e6' });
          yield* drain(mutations);
          const entry = yield* google.getCalendarListEntry(HOLIDAYS);
          expect(entry.backgroundColor).toBe('#cd74e6');

          yield* removeCalendar({ ...target, mode: 'unsubscribe' });
          yield* engine.syncAll;
          expect(yield* find(HOLIDAYS)).toBeUndefined();
          const gone = yield* Effect.flip(google.getCalendarListEntry(HOLIDAYS));
          expect(gone._tag === 'OtherDeviceError' ? httpStatus(gone) : 0).toBe(404);
        }).pipe(Effect.ensuring(Effect.ignore(google.unsubscribeCalendar(HOLIDAYS))));
      }).pipe(Effect.provide(scenario.engine)),
  );
});
