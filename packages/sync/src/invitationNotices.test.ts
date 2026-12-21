import {
  type AppleCalendarClientShape,
  makeFakeAppleCalendarClient,
  unavailableAppleCalendarClient,
} from '@calendar/apple-calendar';
import { ContactsClient, makeFakeContactsClient } from '@calendar/contacts';
import {
  Account,
  APPLE_CALENDAR_ACCOUNT_ID,
  Attendee,
  CalendarInfo,
  EventRecord,
  eventsScope,
  type PlannedNotification,
  SyncState,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  EventRepo,
  reposLayer,
  runMigrations,
  SyncStateRepo,
} from '@calendar/db';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { expect, it } from '@effect/vitest';
import { Duration, Effect, Layer } from 'effect';
import { layer as reactivityLayer } from 'effect/reactivity/Reactivity';
import { TestClock } from 'effect/testing';
import { describe } from 'vite-plus/test';
import { appleCalendarServicesLayer } from './appleCalendarEvents.ts';
import { DeviceContacts } from './deviceContacts.ts';
import { writeEventNotificationSettings } from './deviceSettings.ts';
import { loadInvitations } from './invitations.ts';
import { LocalNotifications } from './localNotifications.ts';
import {
  type DeliveredNotification,
  NotificationSink,
  type NotificationSinkShape,
} from './notificationSink.ts';

const HOUR = 3_600_000;
const ME = 'me@example.com';

/** A scheduled sink like iOS's: what was posted shows in Notification Center until dismissed. */
const scheduledSink = () => {
  const posted: Array<PlannedNotification> = [];
  const presented: Array<DeliveredNotification> = [];
  const dismissed: Array<string> = [];
  const sink: NotificationSinkShape = {
    dismissDelivered: (shouldDismiss) =>
      Effect.gen(function* () {
        const kept: Array<DeliveredNotification> = [];
        for (const delivered of presented) {
          if (yield* shouldDismiss(delivered)) {
            dismissed.push(delivered.key);
          } else {
            kept.push(delivered);
          }
        }
        presented.splice(0, presented.length, ...kept);
      }),
    ensurePermission: Effect.succeed(true),
    kind: 'scheduled',
    post: (planned) =>
      Effect.sync(() => {
        posted.push(planned);
        presented.push({ dismissAt: planned.dismissAt, key: planned.key, target: planned.target });
      }),
    replaceSchedule: () => Effect.void,
  };
  return { dismissed, posted, presented, sink };
};

const testLayer = (
  sink: NotificationSinkShape,
  apple: AppleCalendarClientShape = unavailableAppleCalendarClient('test'),
) =>
  LocalNotifications.layer({ timeZone: () => 'Europe/Vienna' }).pipe(
    Layer.provideMerge(appleCalendarServicesLayer(apple)),
    Layer.provideMerge(DeviceContacts.layer),
    Layer.provideMerge(Layer.succeed(ContactsClient, makeFakeContactsClient({}).client)),
    Layer.provideMerge(Layer.succeed(NotificationSink, sink)),
    Layer.provideMerge(reposLayer),
    Layer.provideMerge(Layer.effectDiscard(runMigrations)),
    Layer.provideMerge(SqliteClient.layer({ filename: ':memory:' })),
    Layer.provideMerge(reactivityLayer),
  );

const now = Date.parse('2026-12-11T09:00:00Z');

const anna = Attendee.make({
  displayName: 'Anna Lee',
  email: 'anna@example.com',
  isOrganizer: true,
  responseStatus: 'accepted',
});
const me = (responseStatus: Attendee['responseStatus']) =>
  Attendee.make({ email: ME, isSelf: true, responseStatus });

const event = (id: string, startOffsetH: number, overrides: Partial<EventRecord> = {}) =>
  EventRecord.make({
    accountId: 'acc',
    attendees: [anna, me('needsAction')],
    calendarId: 'work',
    endUtc: now + (startOffsetH + 1) * HOUR,
    etag: null,
    id,
    isAllDay: false,
    organizerEmail: anna.email,
    startUtc: now + startOffsetH * HOUR,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
    ...overrides,
  });

const calendar = (id: string, isVisible = true) =>
  CalendarInfo.make({
    accessRole: 'owner',
    accountId: 'acc',
    colorHex: '#3b82f6',
    id,
    isPrimary: id === 'work',
    isVisible,
    provider: 'google',
    summary: id,
    timeZone: 'UTC',
  });

const signIn = (...calendars: ReadonlyArray<CalendarInfo>) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(Duration.millis(now));
    yield* (yield* AccountRepo).upsert(
      Account.make({
        contactsEnabled: false,
        createdAt: 1,
        email: ME,
        id: 'acc',
        provider: 'google',
        status: 'ok',
        tasksEnabled: false,
      }),
    );
    yield* (yield* CalendarRepo).upsertMany(calendars);
  });

/** The calendar's first full list is done, as the engine records it. */
const listed = (calendarId: string) =>
  Effect.flatMap(SyncStateRepo, (repo) =>
    repo.set(
      SyncState.make({
        accountId: 'acc',
        lastFullSyncAt: now,
        lastSyncAt: now,
        scope: eventsScope(calendarId),
        status: 'idle',
        syncToken: 'token',
      }),
    ),
  );

const arrive = (...events: ReadonlyArray<EventRecord>) =>
  Effect.flatMap(EventRepo, (repo) => repo.upsertMany(events, { mode: 'pull' }));

const pass = Effect.flatMap(LocalNotifications, (notifications) => notifications.run);

describe('invitation notifications', () => {
  it.effect('tell nothing a first list brought, then each invitation that arrives after', () => {
    const { posted, sink } = scheduledSink();
    return Effect.gen(function* () {
      yield* signIn(calendar('work'));
      // Pages of the first list landed; the list is not done.
      yield* arrive(event('old', 30));
      yield* pass;
      yield* listed('work');
      yield* arrive(event('older', 50));
      yield* pass;
      expect(posted).toEqual([]);

      yield* arrive(
        event('Design sync', 2),
        event('Budget review', 2.5, { attendees: undefined, organizerEmail: undefined }),
      );
      yield* pass;
      yield* pass;
      expect(posted).toEqual([
        {
          body: 'Design sync\nFri, Dec 11 · 12:00 PM – 1:00 PM\nOverlaps Budget review',
          dismissAt: now + 3 * HOUR,
          expiresAt: now + 3 * HOUR,
          fireAt: now,
          key: 'invitation:acc/work/Design sync',
          target: {
            accountId: 'acc',
            answerEventId: 'Design sync',
            calendarId: 'work',
            eventId: 'Design sync',
            kind: 'event',
            startUtc: now + 2 * HOUR,
          },
          title: 'Anna Lee invited you',
        },
      ]);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('tell the first invitation of a calendar that had none when its list was done', () => {
    const { posted, sink } = scheduledSink();
    return Effect.gen(function* () {
      yield* signIn(calendar('work'));
      yield* listed('work');
      yield* pass;
      yield* arrive(event('first', 4));
      yield* pass;
      expect(posted.map((plan) => plan.key)).toEqual(['invitation:acc/work/first']);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('stay silent for a hidden calendar or with the switch off, also afterwards', () => {
    const { posted, sink } = scheduledSink();
    return Effect.gen(function* () {
      yield* signIn(calendar('work', false));
      yield* listed('work');
      yield* pass;
      yield* arrive(event('hidden', 4));
      yield* pass;
      yield* (yield* CalendarRepo).upsertMany([calendar('work')]);
      yield* writeEventNotificationSettings({
        enabled: true,
        includeAppleCalendar: false,
        invitations: false,
      });
      yield* arrive(event('muted', 5));
      yield* pass;
      yield* writeEventNotificationSettings({ enabled: true, includeAppleCalendar: false });
      yield* pass;
      expect(posted).toEqual([]);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('never take a coworker’s invitations for the user’s', () => {
    const { posted, sink } = scheduledSink();
    const kim = Attendee.make({
      email: 'kim@example.com',
      isSelf: true,
      responseStatus: 'needsAction',
    });
    return Effect.gen(function* () {
      // Kim's calendar, shared with the user: Google marks Kim `self` there.
      yield* signIn(calendar('work'), calendar('kim@example.com'));
      yield* listed('work');
      yield* listed('kim@example.com');
      yield* pass;
      yield* arrive(
        event('Kim and Anna', 4, { attendees: [anna, kim], calendarId: 'kim@example.com' }),
        // A meeting both are invited to: Kim's copy lists the user unmarked.
        event('Team sync', 6, {
          attendees: [anna, kim, Attendee.make({ email: ME, responseStatus: 'needsAction' })],
          calendarId: 'kim@example.com',
        }),
        event('Team sync', 6),
      );
      yield* pass;
      expect(posted.map((plan) => plan.key)).toEqual(['invitation:acc/work/Team sync']);
      const listedInvitations = yield* loadInvitations(now, 'Europe/Vienna');
      expect(listedInvitations.map((invitation) => invitation.event.calendarId)).toEqual(['work']);
      // Kim's copy of the same meeting is not something it overlaps.
      expect(listedInvitations[0]?.overlaps).toEqual([]);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('leave Notification Center once answered, and tell one asked again', () => {
    const { dismissed, posted, presented, sink } = scheduledSink();
    return Effect.gen(function* () {
      yield* signIn(calendar('work'));
      yield* listed('work');
      yield* pass;
      yield* arrive(event('sync', 4));
      yield* pass;
      expect(presented.map((delivered) => delivered.key)).toEqual(['invitation:acc/work/sync']);

      yield* arrive(event('sync', 4, { attendees: [anna, me('accepted')] }));
      yield* pass;
      expect(dismissed).toEqual(['invitation:acc/work/sync']);

      // The organizer asks again (a new time): it awaits a reply once more.
      yield* arrive(event('sync', 6));
      yield* pass;
      expect(posted.map((plan) => plan.key)).toEqual([
        'invitation:acc/work/sync',
        'invitation:acc/work/sync',
      ]);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('keep a finished series whose last occurrence was moved past its end', () => {
    const { posted, sink } = scheduledSink();
    return Effect.gen(function* () {
      yield* signIn(calendar('work'));
      yield* listed('work');
      yield* pass;
      // Three daily occurrences, the last two days ago; its last one moved
      // to tomorrow. By its rule the series ended two days ago.
      const lastSlot = now - 48 * HOUR;
      yield* (yield* EventRepo).upsertMany(
        [
          event('daily', -96, { recurrence: ['RRULE:FREQ=DAILY;COUNT=3'], startTimeZone: 'UTC' }),
          event('daily_moved', 24, { originalStartUtc: lastSlot, recurringEventId: 'daily' }),
        ],
        { mode: 'pull' },
      );
      yield* pass;
      expect(
        posted.map((plan) => [plan.key, plan.target?.kind === 'event' ? plan.target.eventId : '']),
      ).toEqual([['invitation:acc/work/daily', 'daily_moved']]);
      const listedInvitations = yield* loadInvitations(now, 'Europe/Vienna');
      expect(listedInvitations.map((invitation) => invitation.answerEventId)).toEqual(['daily']);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('count a series once, by its next occurrence', () => {
    const { posted, sink } = scheduledSink();
    return Effect.gen(function* () {
      yield* signIn(calendar('work'));
      yield* listed('work');
      yield* pass;
      yield* arrive(
        event('weekly', -48, {
          recurrence: ['RRULE:FREQ=WEEKLY;COUNT=4'],
          startTimeZone: 'UTC',
        }),
        event('weekly_2', -48 + 7 * 24 + 1, {
          originalStartUtc: now - 48 * HOUR + 7 * 24 * HOUR,
          recurringEventId: 'weekly',
        }),
      );
      yield* pass;
      expect(posted.map((plan) => [plan.key, plan.target])).toEqual([
        [
          'invitation:acc/work/weekly',
          {
            accountId: 'acc',
            answerEventId: 'weekly',
            calendarId: 'work',
            eventId: 'weekly_2',
            kind: 'event',
            originalStartUtc: now - 48 * HOUR + 7 * 24 * HOUR,
            recurringEventId: 'weekly',
            startUtc: now - 47 * HOUR + 7 * 24 * HOUR,
          },
        ],
      ]);
      const listedInvitations = yield* loadInvitations(now, 'Europe/Vienna');
      expect(listedInvitations.map((invitation) => invitation.repeats)).toEqual([true]);
    }).pipe(Effect.provide(testLayer(sink)));
  });

  it.effect('list an Apple calendar’s invitation, and leave its notification to the system', () => {
    const { posted, sink } = scheduledSink();
    const apple = makeFakeAppleCalendarClient({
      authorization: 'fullAccess',
      calendars: [
        {
          allowsModifications: true,
          colorHex: '#1badf8',
          id: 'ek-work',
          isDefault: true,
          sourceTitle: 'iCloud',
          sourceType: 'calDAV',
          title: 'Work',
          type: 'calDAV',
        },
      ],
      events: [
        {
          event: {
            attendees: [
              {
                email: 'tom@example.com',
                isOrganizer: true,
                isSelf: false,
                name: 'Tom Becker',
                status: 'accepted',
              },
              { email: ME, isOrganizer: false, isSelf: true, status: 'needsAction' },
            ],
            calendarId: 'ek-work',
            endUtc: now + 5 * HOUR,
            hasRecurrence: false,
            id: 'ek-review',
            isAllDay: false,
            isDetached: false,
            organizerEmail: 'tom@example.com',
            startUtc: now + 4 * HOUR,
            status: 'confirmed',
            timeZone: 'UTC',
            title: 'Quarterly review',
            updatedAt: 1,
          },
        },
      ],
    });
    return Effect.gen(function* () {
      yield* signIn(calendar('work'));
      yield* listed('work');
      yield* (yield* AccountRepo).upsert(
        Account.make({
          contactsEnabled: false,
          createdAt: 1,
          displayName: 'Apple Calendar',
          email: '',
          id: APPLE_CALENDAR_ACCOUNT_ID,
          provider: 'apple',
          status: 'ok',
          tasksEnabled: false,
        }),
      );
      yield* (yield* CalendarRepo).upsertMany([
        CalendarInfo.make({
          accessRole: 'owner',
          accountId: APPLE_CALENDAR_ACCOUNT_ID,
          colorHex: '#1badf8',
          id: 'ek-work',
          isPrimary: true,
          isVisible: true,
          provider: 'apple',
          summary: 'Work',
          timeZone: 'UTC',
        }),
      ]);
      yield* pass;
      yield* pass;
      // Listed, answered in Apple's own UI; never notified (the system does).
      const invitations = yield* loadInvitations(now, 'Europe/Vienna');
      expect(
        invitations.map((invitation) => [invitation.answerEventId, invitation.organizer]),
      ).toEqual([['ek-review', 'Tom Becker']]);
      expect(posted).toEqual([]);
    }).pipe(Effect.provide(testLayer(sink, apple.client)));
  });
});
