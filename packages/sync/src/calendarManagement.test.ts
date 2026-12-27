import { AppleCalendarClient, makeFakeAppleCalendarClient } from '@calendar/apple-calendar';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  type CalendarInfo,
  CopySource,
  EventRecord,
  MIRROR_PRESETS,
  PendingOp,
  TokenSet,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  DeviceSettingsRepo,
  EventRepo,
  PendingOpRepo,
  RejectedChangeRepo,
  reposLayer,
  runMigrations,
  SyncStateRepo,
} from '@calendar/db';
import {
  GOOGLE_SCOPES,
  GoogleCalendarClient,
  GooglePeopleClient,
  GoogleTasksClient,
  TokenStore,
} from '@calendar/google';
import { RemindersClient, unavailableRemindersClient } from '@calendar/reminders';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer, Scheduler } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { removeCalendar, renameCalendar } from './calendarManagement.ts';
import { readNewEventSettings, writeNewEventSettings } from './deviceSettings.ts';
import { SyncEngine } from './engine.ts';
import { readMirrors, writeMirrors } from './mirrorSettings.ts';
import { EventMutations } from './mutations.ts';
import { createCalendar } from './newCalendar.ts';
import { FakeGoogle } from './testing/fakeGoogle.ts';

/**
 * Renaming and removing calendars against the fake Google API and the
 * fake EventKit, through the real clients, engine and repos.
 */

const ME = 'me@example.com';
const TEAM = 'team@group.calendar.google.com';
const KIMS = 'kims@group.calendar.google.com';
/** What an account signed in with before the app asked for the whole calendar scope. */
const OLD_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.app.created',
];

const newGoogle = (scopes: ReadonlyArray<string> = GOOGLE_SCOPES) =>
  new FakeGoogle({
    calendars: [
      { accessRole: 'owner', id: ME, primary: true, summary: 'Personal' },
      { accessRole: 'owner', dataOwner: ME, id: TEAM, summary: 'Team' },
      { accessRole: 'owner', dataOwner: 'kim@example.com', id: KIMS, summary: 'Kim' },
    ],
    organizerEmail: ME,
    scopes,
  });

const appleCalendar = (id: string, title: string, isImmutable = false, sourceTitle = 'iCloud') => ({
  allowsModifications: !isImmutable,
  id,
  isDefault: false,
  isImmutable,
  sourceTitle,
  sourceType: 'calDAV' as const,
  title,
  type: 'calDAV' as const,
});

const newApple = () =>
  makeFakeAppleCalendarClient({
    calendars: [
      appleCalendar('ek-family', 'Family'),
      appleCalendar('ek-private', 'Private'),
      appleCalendar('ek-fixed', 'Fixed', true),
    ],
  });

const layerOf = (
  google: FakeGoogle,
  apple: ReturnType<typeof newApple>,
  granted: ReadonlyArray<string> = GOOGLE_SCOPES,
) =>
  SyncEngine.layer.pipe(
    Layer.provideMerge(EventMutations.layer),
    Layer.provideMerge(appleCalendarServicesLayer(apple.client)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
    Layer.provideMerge(Layer.succeed(RemindersClient, unavailableRemindersClient('test'))),
    Layer.provideMerge(GoogleCalendarClient.layer),
    Layer.provideMerge(GoogleTasksClient.layer),
    Layer.provideMerge(GooglePeopleClient.layer),
    Layer.provideMerge(
      TokenStore.layerMemoryWith(
        ['acc-1', 'acc-2'].map((id) => [
          id,
          TokenSet.make({
            accessToken: 'access',
            expiresAt: 0,
            refreshToken: 'refresh',
            scopes: [...granted],
          }),
        ]),
      ),
    ),
    Layer.provideMerge(google.layer),
  );

const account = (id: string, provider: 'apple' | 'google', email: string) =>
  Account.make({
    contactsEnabled: false,
    createdAt: 1,
    email,
    id,
    provider,
    status: 'ok',
    tasksEnabled: false,
  });

const signIn = Effect.gen(function* () {
  const accounts = yield* AccountRepo;
  yield* accounts.upsert(account('acc-1', 'google', ME));
  yield* accounts.upsert(account(APPLE_CALENDAR_ACCOUNT_ID, 'apple', ''));
  yield* (yield* SyncEngine).syncAll;
});

const calendarsNow = Effect.map(
  Effect.flatMap(CalendarRepo, (repo) => repo.list()),
  (calendars) =>
    new Map(calendars.map((calendar): [string, CalendarInfo] => [calendar.id, calendar])),
);
const team = { accountId: 'acc-1', calendarId: TEAM };
const kims = { accountId: 'acc-1', calendarId: KIMS };
const family = { accountId: APPLE_CALENDAR_ACCOUNT_ID, calendarId: 'ek-family' };
const familyRef = { kind: 'apple', source: 'iCloud', title: 'Family' } as const;
const privateRef = { kind: 'apple', source: 'iCloud', title: 'Private' } as const;
const mirror = {
  busyLabel: 'Busy',
  destination: { calendarId: TEAM, email: ME, kind: 'google' as const, title: 'Team' },
  ...MIRROR_PRESETS.titleLocation,
  id: 'mirror-1',
  monthsAhead: 3,
  name: 'To the team',
  sources: [familyRef],
  timeZone: 'UTC',
  updatedAt: 1,
};
const event = (calendarId: string, id: string, accountId = 'acc-1') =>
  EventRecord.make({
    accountId,
    calendarId,
    endUtc: 7_200_000,
    etag: null,
    id,
    isAllDay: false,
    startUtc: 3_600_000,
    status: 'confirmed',
    syncedAt: 1,
    syncStatus: 'pending',
    title: 'Planning',
    transparency: 'opaque',
    updatedAt: 1,
    visibility: 'default',
  });
const googleEvent = (id: string) => ({
  end: { dateTime: '1970-01-01T02:00:00Z' },
  id,
  start: { dateTime: '1970-01-01T01:00:00Z' },
  status: 'confirmed' as const,
  summary: 'Planning',
});
const eventsOf = (id: string) => `/calendars/${encodeURIComponent(id)}/events`;
/** Waiting in backoff, so no drain takes it first. */
const queued = (op: Partial<PendingOp> & Pick<PendingOp, 'id' | 'kind'>) =>
  PendingOp.make({
    accountId: 'acc-1',
    attempts: 1,
    calendarId: TEAM,
    createdAt: 1,
    eventId: op.id,
    nextAttemptAt: Number.MAX_SAFE_INTEGER,
    ...op,
  });
const enqueue = (...ops: ReadonlyArray<PendingOp>) =>
  Effect.flatMap(PendingOpRepo, (repo) =>
    Effect.forEach(ops, (op) => repo.enqueue(op), { concurrency: 1, discard: true }),
  );
const queueIds = Effect.map(
  Effect.flatMap(PendingOpRepo, (repo) => repo.listAll),
  (ops) => ops.map((op) => op.id),
);
/** The drain a mutation kicks must not run between two lines of a test (see tasks.test.ts). */
const noYield = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, Number.MAX_SAFE_INTEGER);

const scenario = <A, E>(
  body: (world: {
    readonly apple: ReturnType<typeof newApple>;
    readonly google: FakeGoogle;
  }) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof layerOf>>>,
  options: {
    /** What Google enforces. */
    readonly enforced?: ReadonlyArray<string>;
    /** What the stored sign-in says it was granted. */
    readonly granted?: ReadonlyArray<string>;
  } = {},
) => {
  const google = newGoogle(options.enforced);
  const apple = newApple();
  return Effect.andThen(signIn, body({ apple, google })).pipe(
    noYield,
    Effect.provide(layerOf(google, apple, options.granted)),
  );
};

describe('what a calendar allows', () => {
  it.effect('delete for one’s own, unsubscribe for someone else’s, neither for the primary', () =>
    scenario(() =>
      Effect.gen(function* () {
        const calendars = yield* calendarsNow;
        expect(
          [ME, TEAM, KIMS, 'ek-family', 'ek-fixed'].map((id) => calendars.get(id)?.removal),
        ).toEqual([undefined, 'delete', 'unsubscribe', 'delete', undefined]);
      }),
    ),
  );
});

describe('renameCalendar', () => {
  it.effect('renames it in Google and here, and in the refs that show its name', () =>
    scenario(() =>
      Effect.gen(function* () {
        yield* writeMirrors([mirror]);
        yield* renameCalendar({ ...team, title: '  Crew ' });
        expect((yield* calendarsNow).get(TEAM)?.summary).toBe('Crew');
        yield* (yield* SyncEngine).syncAll;
        expect((yield* calendarsNow).get(TEAM)?.summary).toBe('Crew');
        const [stored] = yield* readMirrors;
        expect(stored?.destination.title).toBe('Crew');
        // Its id names it: nothing the mirror writes changed.
        expect(stored?.updatedAt).toBe(1);
      }),
    ),
  );

  it.effect('takes the mirrors and the default calendar of an Apple calendar along', () =>
    scenario(({ apple }) =>
      Effect.gen(function* () {
        yield* writeMirrors([mirror]);
        yield* writeNewEventSettings({ calendar: familyRef });
        yield* renameCalendar({ ...family, title: 'Home' });
        expect(apple.state.calendars.get('ek-family')?.title).toBe('Home');
        expect((yield* readMirrors)[0]?.sources).toEqual([{ ...familyRef, title: 'Home' }]);
        expect((yield* readNewEventSettings).calendar).toEqual({ ...familyRef, title: 'Home' });
      }),
    ),
  );

  it.effect('refuses a name another Apple calendar has while something finds it by name', () =>
    scenario(({ apple }) =>
      Effect.gen(function* () {
        yield* writeNewEventSettings({ calendar: familyRef });
        const refused = yield* Effect.flip(renameCalendar({ ...family, title: 'Private' }));
        expect(refused.message).toContain('There is already a calendar “Private”');
        expect(apple.state.calendars.get('ek-family')?.title).toBe('Family');
        // Nor may another take the name it is found by, renamed or new.
        const taking = { ...family, calendarId: 'ek-private', title: 'Family' };
        const renaming = yield* Effect.flip(renameCalendar(taking));
        const creating = yield* Effect.flip(createCalendar({ kind: 'apple', title: 'Family' }));
        expect(renaming.message).toContain('There is already a calendar “Family”');
        expect(creating.message).toContain('There is already a calendar “Family”');
        expect(apple.state.calendars.get('ek-private')?.title).toBe('Private');
        expect(apple.state.calls).not.toContain('createCalendar');
        // Found by nothing, two of a name are the person's business.
        yield* writeNewEventSettings({ calendar: 'lastUsed' });
        yield* renameCalendar(taking);
        expect(apple.state.calendars.get('ek-private')?.title).toBe('Family');
      }),
    ),
  );

  it.effect('leaves the default calendar on no name only a read-only namesake keeps', () =>
    scenario(({ apple }) =>
      Effect.gen(function* () {
        apple.state.calendars.set('ek-shared', appleCalendar('ek-shared', 'Family', true));
        yield* (yield* SyncEngine).syncAll;
        yield* writeMirrors([mirror]);
        yield* writeNewEventSettings({ calendar: familyRef });
        yield* renameCalendar({ ...family, title: 'Home' });
        // New events only ever went to the one that takes them.
        const homeRef = { ...familyRef, title: 'Home' };
        expect((yield* readNewEventSettings).calendar).toEqual(homeRef);
        // The mirror may have read either.
        expect((yield* readMirrors)[0]?.sources).toEqual([familyRef]);
        apple.state.calendars.set('ek-other', appleCalendar('ek-other', 'Home', true));
        yield* (yield* SyncEngine).syncAll;
        yield* removeCalendar({ ...family, mode: 'delete' });
        expect((yield* readNewEventSettings).calendar).toBe('lastUsed');
      }),
    ),
  );

  it.effect('a new calendar may have the name of one in another Apple account', () =>
    scenario(({ apple }) =>
      Effect.gen(function* () {
        apple.state.calendars.set('ek-mac', appleCalendar('ek-mac', 'Work', false, 'On My Mac'));
        yield* writeNewEventSettings({
          calendar: { ...familyRef, source: 'On My Mac', title: 'Work' },
        });
        const create = createCalendar({ kind: 'apple', title: 'Work' });
        // Without a default calendar it may be filed in either account.
        expect((yield* Effect.flip(create)).message).toContain('already a calendar “Work”');
        apple.state.calendars.set('ek-private', {
          ...appleCalendar('ek-private', 'Private'),
          isDefault: true,
        });
        yield* create;
        expect(apple.state.calls).toContain('createCalendar');
      }),
    ),
  );

  it.effect('takes along what was set to it while the provider was asked', () => {
    const google = newGoogle();
    const apple = newApple();
    return Effect.gen(function* () {
      yield* signIn;
      const context = yield* Effect.context<DeviceSettingsRepo>();
      const { renameCalendar: rename } = apple.client;
      const slow = {
        ...apple.client,
        renameCalendar: (change: Parameters<typeof rename>[0]) =>
          Effect.tap(rename(change), () =>
            Effect.andThen(
              writeMirrors([mirror]),
              writeNewEventSettings({ calendar: familyRef }),
            ).pipe(Effect.provideContext(context), Effect.orDie),
          ),
      };
      yield* renameCalendar({ ...family, title: 'Home' }).pipe(
        Effect.provideService(AppleCalendarClient, slow),
      );
      const homeRef = { ...familyRef, title: 'Home' };
      expect((yield* readMirrors)[0]?.sources).toEqual([homeRef]);
      expect((yield* readNewEventSettings).calendar).toEqual(homeRef);
    }).pipe(noYield, Effect.provide(layerOf(google, apple)));
  });

  it.effect('changes nothing when the new name would set the mirrors against each other', () =>
    scenario(({ apple }) =>
      Effect.gen(function* () {
        // One reads Family; the other copies into a Home this device does not have.
        const home = { kind: 'apple', source: 'iCloud', title: 'Home' } as const;
        yield* writeMirrors([
          { ...mirror, destination: privateRef, sources: [familyRef] },
          { ...mirror, destination: home, id: 'mirror-2', sources: [privateRef] },
        ]);
        const before = yield* readMirrors;
        const refused = yield* Effect.flip(renameCalendar({ ...family, title: 'Home' }));
        expect(refused.reason).toBe('failed');
        expect(apple.state.calendars.get('ek-family')?.title).toBe('Family');
        expect(yield* readMirrors).toEqual(before);
      }),
    ),
  );

  it.effect('refuses an empty name and calendars that are not one’s own, before any request', () =>
    scenario(({ apple, google }) =>
      Effect.gen(function* () {
        const before = google.requests.length;
        const messages = yield* Effect.forEach(
          [
            { ...team, title: '  ' },
            { ...kims, title: 'Mine' },
            { ...family, calendarId: 'ek-fixed', title: 'Loose' },
            { ...team, calendarId: 'nowhere', title: 'Gone' },
          ],
          (target) => Effect.map(Effect.flip(renameCalendar(target)), (error) => error.message),
          { concurrency: 1 },
        );
        expect(messages).toEqual([
          'A calendar needs a name.',
          "“Kim” can't be renamed.",
          "“Fixed” can't be renamed.",
          'This calendar can no longer be found.',
        ]);
        expect(google.requests).toHaveLength(before);
        expect(apple.state.calls).not.toContain('renameCalendar');
      }),
    ),
  );
});

describe('removeCalendar', () => {
  it.effect('deletes it for good, with its events, queued edits and the default calendar', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const googleRef = { calendarId: TEAM, email: ME, kind: 'google' as const };
        yield* writeNewEventSettings({ calendar: googleRef });
        yield* writeMirrors([mirror]);
        yield* (yield* EventRepo).upsertMany([event(TEAM, 'a'), event(ME, 'b')]);
        yield* enqueue(
          queued({ id: 'here', kind: 'create', payload: event(TEAM, 'a') }),
          queued({ calendarId: ME, id: 'elsewhere', kind: 'create', payload: event(ME, 'b') }),
        );
        yield* removeCalendar({ ...team, mode: 'delete' });

        expect(google.requests.some((call) => call.method === 'DELETE')).toBe(true);
        expect((yield* calendarsNow).has(TEAM)).toBe(false);
        const window = yield* (yield* EventRepo).getWindow(0, Number.MAX_SAFE_INTEGER);
        expect(window.singles.map((row) => row.id)).toEqual(['b']);
        expect(yield* queueIds).toEqual(['elsewhere']);
        expect((yield* readNewEventSettings).calendar).toBe('lastUsed');
        // The mirror stays, to say what is missing.
        expect(yield* readMirrors).toHaveLength(1);
      }),
    ),
  );

  it.effect('drops an edit made while Google was asked, too', () =>
    scenario(() =>
      Effect.gen(function* () {
        const google = yield* GoogleCalendarClient;
        const repo = yield* PendingOpRepo;
        const meanwhile = queued({ id: 'late', kind: 'create', payload: event(TEAM, 'a') });
        yield* removeCalendar({ ...team, mode: 'delete' }).pipe(
          Effect.provideService(GoogleCalendarClient, {
            ...google,
            deleteCalendar: (calendar) =>
              google
                .deleteCalendar(calendar)
                .pipe(Effect.tap(() => Effect.orDie(repo.enqueue(meanwhile)))),
          }),
        );
        expect(yield* queueIds).toEqual([]);
      }),
    ),
  );

  it.effect('takes back a move made while Google was asked, in either direction', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const calendar = yield* GoogleCalendarClient;
        const events = yield* EventRepo;
        const mutations = yield* EventMutations;
        google.putEvent(ME, googleEvent('kept'));
        google.putEvent(TEAM, googleEvent('gone'));
        yield* (yield* SyncEngine).syncAll;
        const move = (eventId: string, from: string, to: string) =>
          mutations.moveEvent({
            accountId: 'acc-1',
            calendarId: from,
            eventId,
            target: { accountId: 'acc-1', calendarId: to },
          });
        yield* removeCalendar({ ...team, mode: 'delete' }).pipe(
          Effect.provideService(GoogleCalendarClient, {
            ...calendar,
            deleteCalendar: (ref) =>
              calendar
                .deleteCalendar(ref)
                .pipe(
                  Effect.tap(() =>
                    Effect.orDie(Effect.andThen(move('kept', ME, TEAM), move('gone', TEAM, ME))),
                  ),
                ),
          }),
        );
        expect(yield* queueIds).toEqual([]);
        // Google has it in the calendar it never left; the other went with its own.
        expect((yield* events.getById('acc-1', ME, 'kept'))?.syncStatus).toBe('synced');
        expect(yield* events.getById('acc-1', ME, 'gone')).toBeNull();
        expect(yield* events.getById('acc-1', TEAM, 'kept')).toBeNull();
      }),
    ),
  );

  it.effect('takes back an event copied in from another account meanwhile', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const calendar = yield* GoogleCalendarClient;
        const engine = yield* SyncEngine;
        const mutations = yield* EventMutations;
        google.putEvent(ME, googleEvent('theirs'));
        yield* (yield* AccountRepo).upsert(account('acc-2', 'google', 'other@example.com'));
        yield* engine.syncAll;
        const move = mutations.moveEvent({
          accountId: 'acc-2',
          calendarId: ME,
          eventId: 'theirs',
          target: { accountId: 'acc-1', calendarId: TEAM },
        });
        yield* removeCalendar({ ...team, mode: 'delete' }).pipe(
          Effect.provideService(GoogleCalendarClient, {
            ...calendar,
            deleteCalendar: (ref) =>
              calendar.deleteCalendar(ref).pipe(Effect.tap(() => Effect.orDie(move))),
          }),
        );
        // Not the copy, and not the delete that waited for it either.
        expect(yield* queueIds).toEqual([]);
        yield* TestClock.adjust('20 minutes');
        yield* mutations.processPendingOps;
        yield* engine.syncAll;
        const row = yield* (yield* EventRepo).getById('acc-2', ME, 'theirs');
        expect(row?.syncStatus).toBe('synced');
        expect(
          google.requests.some((call) => call.method === 'DELETE' && /events/.test(call.url)),
        ).toBe(false);
      }),
    ),
  );

  it.effect('keeps no list token from a list that still names it', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const listToken = Effect.gen(function* () {
          return (yield* (yield* SyncStateRepo).get('acc-1', 'calendarList'))?.syncToken ?? null;
        });
        expect(yield* listToken).not.toBeNull();
        google.namesRemovedCalendars = true;
        yield* removeCalendar({ ...team, mode: 'delete' });
        yield* (yield* SyncEngine).syncAll;
        expect(yield* listToken).toBeNull();
      }),
    ),
  );

  it.effect('is not read by a pass already under way', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const engine = yield* SyncEngine;
        const run = Effect.runSyncWith(yield* Effect.context());
        const before = google.requests.length;
        google.onRequest = ({ url }) => {
          if (url.includes(eventsOf(ME))) {
            run(engine.calendarRemoved(team));
          }
        };
        yield* engine.syncAll;
        const read = google.requests.slice(before).map((call) => call.url);
        expect(read.some((url) => url.includes(eventsOf(ME)))).toBe(true);
        expect(read.some((url) => url.includes(eventsOf(TEAM)))).toBe(false);
      }),
    ),
  );

  it.effect('keeps it away while Google’s list still names it, then believes the list again', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const engine = yield* SyncEngine;
        google.namesRemovedCalendars = true;
        yield* removeCalendar({ ...team, mode: 'delete' });
        yield* engine.syncAll;
        yield* TestClock.adjust('5 minutes');
        yield* engine.syncAll;
        expect((yield* calendarsNow).has(TEAM)).toBe(false);
        // Someone restored it, or it was subscribed to again.
        yield* TestClock.adjust('11 minutes');
        yield* engine.syncAll;
        expect((yield* calendarsNow).has(TEAM)).toBe(true);
      }),
    ),
  );

  it.effect('is not put back by a list that is being stored meanwhile', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const engine = yield* SyncEngine;
        const calendars = yield* CalendarRepo;
        const { upsertMany } = calendars;
        const started = yield* Deferred.make<void>();
        // Holds the page back between the check and the store.
        const held = CalendarRepo.of({
          ...calendars,
          upsertMany: (rows) =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.yieldNow),
              Effect.andThen(Effect.yieldNow),
              Effect.andThen(Effect.yieldNow),
              Effect.andThen(upsertMany(rows)),
            ),
        });
        google.namesRemovedCalendars = true;
        yield* (yield* SyncStateRepo).remove('acc-1', 'calendarList');
        const pass = yield* Effect.flatMap(SyncEngine, (slow) => slow.syncAll).pipe(
          Effect.provide(SyncEngine.layer.pipe(Layer.provide(Layer.succeed(CalendarRepo, held))), {
            local: true,
          }),
          Effect.forkChild,
        );
        yield* Deferred.await(started);
        yield* engine.calendarRemoved(team);
        yield* calendars.purge('acc-1', [TEAM]);
        yield* Fiber.join(pass);
        expect((yield* calendarsNow).has(TEAM)).toBe(false);
      }),
    ),
  );

  it.effect('keeps it away after the app was closed and opened again, too', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        google.namesRemovedCalendars = true;
        yield* removeCalendar({ ...team, mode: 'delete' });
        const opened = Effect.flatMap(SyncEngine, (engine) => engine.syncAll);
        yield* opened.pipe(Effect.provide(SyncEngine.layer, { local: true }));
        expect((yield* calendarsNow).has(TEAM)).toBe(false);
      }),
    ),
  );

  it.effect('unsubscribes from someone else’s calendar through the list, never deletes it', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const refused = yield* Effect.flip(removeCalendar({ ...kims, mode: 'delete' }));
        expect(refused.message).toBe("“Kim” can't be deleted.");
        yield* removeCalendar({ ...kims, mode: 'unsubscribe' });
        expect(
          google.requests
            .filter((call) => call.method === 'DELETE')
            .map((call) => new URL(call.url).pathname),
        ).toEqual([`/calendar/v3/users/me/calendarList/${encodeURIComponent(KIMS)}`]);
        expect((yield* calendarsNow).has(KIMS)).toBe(false);
      }),
    ),
  );

  it.effect('waits for an item on its way in or out, which would be lost with it', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        const held = CopySource.make({ kind: 'held', opIds: ['delete-in-team'] });
        const waiting: ReadonlyArray<ReadonlyArray<PendingOp>> = [
          [queued({ calendarId: ME, id: 'move-in', kind: 'move', targetCalendarId: TEAM })],
          [queued({ id: 'move-out', kind: 'move', targetCalendarId: ME })],
          [
            queued({
              copySource: CopySource.make({
                event: event('ek-family', 'ek-1', APPLE_CALENDAR_ACCOUNT_ID),
                kind: 'appleEvent',
              }),
              id: 'copy-in',
              kind: 'create',
              payload: event(TEAM, 'copy-in'),
            }),
          ],
          [
            queued({ id: 'delete-in-team', kind: 'delete' }),
            queued({
              calendarId: ME,
              copySource: held,
              id: 'copy-out',
              kind: 'create',
              payload: event(ME, 'copy-out'),
            }),
          ],
        ];
        const queue = yield* PendingOpRepo;
        for (const ops of waiting) {
          yield* enqueue(...ops);
          const refused = yield* Effect.flip(removeCalendar({ ...team, mode: 'delete' }));
          expect(refused.message).toContain('still on its way to or from “Team”');
          for (const id of yield* queueIds) {
            yield* queue.remove(id);
          }
        }
        expect(google.requests.some((call) => call.method === 'DELETE')).toBe(false);
        expect((yield* calendarsNow).has(TEAM)).toBe(true);
      }),
    ),
  );

  it.effect('finishes here when another device deleted it first', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        google.removeCalendar(TEAM);
        yield* removeCalendar({ ...team, mode: 'delete' });
        expect((yield* calendarsNow).has(TEAM)).toBe(false);
      }),
    ),
  );

  it.effect('changes nothing here when Google refuses or cannot be reached', () =>
    scenario(({ google }) =>
      Effect.gen(function* () {
        yield* enqueue(queued({ id: 'kept', kind: 'create', payload: event(TEAM, 'a') }));
        google.fault = (call) => (call.method === 'DELETE' ? 'refused' : undefined);
        const refused = yield* Effect.flip(removeCalendar({ ...team, mode: 'delete' }));
        expect(refused.reason).toBe('failed');
        expect((yield* calendarsNow).has(TEAM)).toBe(true);
        expect(yield* queueIds).toEqual(['kept']);
      }),
    ),
  );

  it.effect('deletes an Apple calendar with its events; a namesake keeps the default', () =>
    scenario(({ apple }) =>
      Effect.gen(function* () {
        yield* writeNewEventSettings({ calendar: privateRef });
        apple.state.calendars.set('ek-twin', appleCalendar('ek-twin', 'Private'));
        yield* (yield* SyncEngine).syncAll;
        yield* removeCalendar({ ...family, calendarId: 'ek-private', mode: 'delete' });
        expect(apple.state.calendars.has('ek-private')).toBe(false);
        expect((yield* readNewEventSettings).calendar).toEqual(privateRef);
        yield* removeCalendar({ ...family, calendarId: 'ek-twin', mode: 'delete' });
        expect((yield* readNewEventSettings).calendar).toBe('lastUsed');
      }),
    ),
  );
});

describe('an account signed in with the scopes of before', () => {
  const needsSignIn = {
    message: `${ME} has not allowed Solunivo to create and change calendars. Sign in again to allow it.`,
    reason: 'needsSignIn',
  };

  it.effect('is told to sign in again, without a request that can only fail', () =>
    scenario(
      ({ google }) =>
        Effect.gen(function* () {
          const before = google.requests.length;
          expect(yield* Effect.flip(renameCalendar({ ...team, title: 'Crew' }))).toMatchObject(
            needsSignIn,
          );
          expect(yield* Effect.flip(removeCalendar({ ...team, mode: 'delete' }))).toMatchObject(
            needsSignIn,
          );
          expect(google.requests).toHaveLength(before);
        }),
      { enforced: OLD_SCOPES, granted: OLD_SCOPES },
    ),
  );

  it.effect('is told so too when only Google knows', () =>
    scenario(
      () =>
        Effect.gen(function* () {
          expect(
            yield* Effect.flip(removeCalendar({ ...kims, mode: 'unsubscribe' })),
          ).toMatchObject(needsSignIn);
          expect((yield* calendarsNow).has(KIMS)).toBe(true);
        }),
      { enforced: OLD_SCOPES },
    ),
  );

  it.effect('gets its color back and the reason; the scopes of today paint it', () => {
    const paint = Effect.gen(function* () {
      const mutations = yield* EventMutations;
      yield* mutations.setCalendarColor({ ...kims, colorHex: '#16a765' });
      yield* mutations.processPendingOps;
      return {
        color: (yield* calendarsNow).get(KIMS)?.colorHex,
        rejected: (yield* (yield* RejectedChangeRepo).list).map((change) => change.cause),
      };
    });
    return Effect.gen(function* () {
      const before = yield* scenario(() => paint, { enforced: OLD_SCOPES });
      expect(before).toEqual({ color: '#4285f4', rejected: ['scope'] });
      const now = yield* scenario(() => paint);
      expect(now).toEqual({ color: '#16a765', rejected: [] });
    });
  });
});
