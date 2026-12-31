import type { PlannedNotification } from '@calendar/core';
import type { DeliveredNotification } from '@calendar/sync';
import { Clock, Effect, Exit } from 'effect';
import type {
  NotificationAction,
  NotificationRequestInput,
  SchedulableTriggerInputTypes,
} from 'expo-notifications';
import { describe, expect, it } from 'vite-plus/test';
import {
  INVITATION_CATEGORY,
  makeIosNotificationSink,
  type NotificationsModule,
  type PresentedNotification,
} from './notificationSink.ts';

const presented = (identifier: string, data?: Record<string, unknown>): PresentedNotification => ({
  request: { content: data === undefined ? {} : { data }, identifier },
});

const fakeNotifications = (
  options: {
    /**
     * The OS's clock. With one, a dated request is refused unless its whole
     * second is still ahead: expo-notifications hands iOS the seconds left
     * as a time interval, which must be greater than zero.
     */
    clock?: () => number;
    /** Runs while the old schedule is cancelled: time passes, the app is suspended. */
    onCancel?: () => void;
    /** Runs while the delivered list is read, as `onCancel` does for the cancel. */
    onListing?: () => void;
    presented?: ReadonlyArray<PresentedNotification>;
    presentedFails?: boolean;
    /** An identifier the OS refuses whatever its time. */
    refuses?: string;
  } = {},
) => {
  const dismissed: Array<string> = [];
  const scheduled: Array<NotificationRequestInput> = [];
  const categories: Array<{ actions: ReadonlyArray<NotificationAction>; identifier: string }> = [];
  let cancelled = 0;
  const module: NotificationsModule = {
    cancelAllScheduledNotificationsAsync: () => {
      cancelled += 1;
      options.onCancel?.();
      return Promise.resolve();
    },
    dismissNotificationAsync: (identifier) => {
      dismissed.push(identifier);
      return Promise.resolve();
    },
    getPermissionsAsync: () => Promise.resolve({ canAskAgain: true, granted: true }),
    getPresentedNotificationsAsync: () => {
      options.onListing?.();
      return options.presentedFails
        ? Promise.reject(new Error('no presenter'))
        : Promise.resolve(options.presented ?? []);
    },
    requestPermissionsAsync: () => Promise.resolve({ granted: true }),
    SchedulableTriggerInputTypes: { DATE: 'date' as SchedulableTriggerInputTypes.DATE },
    scheduleNotificationAsync: (request) => {
      const { trigger } = request;
      const date =
        trigger !== null && typeof trigger === 'object' && 'date' in trigger
          ? new Date(trigger.date).getTime()
          : undefined;
      const now = options.clock?.();
      if (
        request.identifier === options.refuses ||
        (date !== undefined && now !== undefined && Math.floor(date / 1000) * 1000 <= now)
      ) {
        return Promise.reject(new Error('ERR_NOTIFICATIONS_FAILED_TO_SCHEDULE'));
      }
      scheduled.push(request);
      return Promise.resolve(request.identifier ?? '');
    },
    setNotificationCategoryAsync: (identifier, actions) => {
      categories.push({ actions, identifier });
      return Promise.resolve();
    },
    setNotificationHandler: () => undefined,
  };
  return { cancelled: () => cancelled, categories, dismissed, module, scheduled };
};

/** The sink under test, narrowed to the scheduled kind it always is. */
const scheduledSink = (module: NotificationsModule) => {
  const sink = makeIosNotificationSink(module);
  if (sink.kind !== 'scheduled') {
    throw new Error('the iOS sink is scheduled');
  }
  return sink;
};

const start = Date.parse('2026-03-04T09:00:00Z');
const target = {
  accountId: 'acc',
  calendarId: 'cal',
  eventId: 'ev',
  kind: 'event' as const,
  startUtc: start,
};
const meeting: PlannedNotification = {
  body: 'In 10 minutes · 9:00 AM',
  dismissAt: Date.parse('2026-03-04T10:00:00Z'),
  expiresAt: start + 5 * 60_000,
  fireAt: start - 10 * 60_000,
  key: `event:acc/cal/ev:${String(start)}:10`,
  target,
  title: 'Standup',
};
const birthday: PlannedNotification = {
  body: 'Turns 32 today',
  expiresAt: Date.parse('2026-03-05T00:00:00Z'),
  fireAt: Date.parse('2026-03-04T08:00:00Z'),
  key: 'birthday:a:2026-03-04:0',
  title: '🎂 Alice',
};

const lunch: PlannedNotification = {
  body: 'In 10 minutes · 12:00 PM',
  expiresAt: Date.parse('2026-03-04T12:05:00Z'),
  fireAt: Date.parse('2026-03-04T11:50:00Z'),
  key: 'event:acc/cal/lunch:1:10',
  title: 'Lunch',
};

/**
 * Hands `planned` over from `start`, the cancel ending at `end` and the
 * look at the delivered list at `listed`: the OS's clock and the sink's
 * are the same one.
 */
const handOver = async (
  time: { readonly end?: number; readonly listed?: number; readonly start: number },
  planned: ReadonlyArray<PlannedNotification>,
  options: Omit<
    NonNullable<Parameters<typeof fakeNotifications>[0]>,
    'clock' | 'onCancel' | 'onListing'
  > = {},
) => {
  let now = time.start;
  const fake = fakeNotifications({
    ...options,
    clock: () => now,
    onCancel: () => {
      now = time.end ?? now;
    },
    onListing: () => {
      now = time.listed ?? now;
    },
  });
  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      yield* Effect.provideService(
        scheduledSink(fake.module).replaceSchedule(planned),
        Clock.Clock,
        {
          ...clock,
          currentTimeMillis: Effect.sync(() => now),
          currentTimeMillisUnsafe: () => now,
        },
      );
    }),
  );
  return { exit, fake };
};

/** What the fake OS was handed, as `[identifier, 'now' | 'later']`. */
const handed = (fake: ReturnType<typeof fakeNotifications>) =>
  fake.scheduled.map((request) => [request.identifier, request.trigger === null ? 'now' : 'later']);

describe('makeIosNotificationSink', () => {
  it('a reminder whose moment came during the hand-over is shown, and the later ones still scheduled', async () => {
    // The pass planned the meeting's reminder as still ahead; by the time the
    // old set is cancelled and this one is handed over, its moment is here.
    const { exit, fake } = await handOver({ end: meeting.fireAt, start: meeting.fireAt - 1 }, [
      meeting,
      lunch,
    ]);
    expect(handed(fake)).toEqual([
      [meeting.key, 'now'],
      [lunch.key, 'later'],
    ]);
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it('a reminder the OS delivered just before the hand-over is not shown a second time', async () => {
    const { exit, fake } = await handOver(
      { end: meeting.fireAt, start: meeting.fireAt - 1 },
      [meeting, lunch],
      { presented: [presented(meeting.key, { fireAt: meeting.fireAt })] },
    );
    expect(handed(fake)).toEqual([[lunch.key, 'later']]);
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it('a reminder is shown when the OS will not say whether it was delivered', async () => {
    const { exit, fake } = await handOver(
      { end: meeting.fireAt, start: meeting.fireAt - 1 },
      [meeting, lunch],
      { presentedFails: true },
    );
    expect(handed(fake)).toEqual([
      [meeting.key, 'now'],
      [lunch.key, 'later'],
    ]);
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it('a reminder due before the old schedule is cancelled is not shown again once cleared', async () => {
    // The app was suspended between the plan and the cancel: the old
    // schedule delivered the birthday, and the person swiped it away.
    const { exit, fake } = await handOver({ start: birthday.fireAt + 60 * 60_000 }, [
      birthday,
      lunch,
    ]);
    expect(handed(fake)).toEqual([[lunch.key, 'later']]);
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  for (const { time, when } of [
    { time: { end: meeting.expiresAt }, when: 'the cancel' },
    { time: { end: meeting.fireAt, listed: meeting.expiresAt }, when: 'the look at the list' },
  ]) {
    it(`a hand-over suspended during ${when} and resumed hours later shows nothing that is over`, async () => {
      const { exit, fake } = await handOver({ ...time, start: meeting.fireAt - 1 }, [
        meeting,
        lunch,
      ]);
      expect(handed(fake)).toEqual([[lunch.key, 'later']]);
      expect(Exit.isSuccess(exit)).toBe(true);
    });
  }

  it('one reminder the OS refuses does not cost the ones after it, and the hand-over still fails', async () => {
    const { exit, fake } = await handOver(
      { start: meeting.fireAt - 60 * 60_000 },
      [meeting, lunch],
      { refuses: meeting.key },
    );
    expect(handed(fake)).toEqual([[lunch.key, 'later']]);
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it('schedules each plan under its key with the dismissal and the target in the payload', async () => {
    const { fake } = await handOver({ start: birthday.fireAt - 60 * 60_000 }, [meeting, birthday]);
    expect(fake.cancelled()).toBe(1);
    expect(fake.scheduled.map((request) => [request.identifier, request.content.data])).toEqual([
      [meeting.key, { dismissAt: meeting.dismissAt, fireAt: meeting.fireAt, target }],
      [birthday.key, { fireAt: birthday.fireAt }],
    ]);
    expect(fake.scheduled[0]!.trigger).toEqual({ date: new Date(meeting.fireAt), type: 'date' });
  });

  it('hands each delivered notification, decoded, to the rule and dismisses the ones it approves', async () => {
    const taskTarget = {
      accountId: 'acc',
      dueDate: '2026-03-04',
      kind: 'task' as const,
      listId: 'inbox',
      taskId: 't1',
    };
    const fake = fakeNotifications({
      presented: [
        presented('over', { dismissAt: 1000, target }),
        presented('ongoing', { dismissAt: 2001 }),
        presented('birthday'),
        presented('odd-payload', { dismissAt: '1000', target: { kind: 'task' } }),
        presented('rent', { target: taskTarget }),
      ],
    });
    const seen: Array<DeliveredNotification> = [];
    await Effect.runPromise(
      scheduledSink(fake.module).dismissDelivered((delivered) => {
        seen.push(delivered);
        return Effect.succeed(delivered.key === 'over' || delivered.key === 'rent');
      }),
    );
    expect(seen).toEqual([
      { dismissAt: 1000, key: 'over', target },
      { dismissAt: 2001, key: 'ongoing', target: undefined },
      { dismissAt: undefined, key: 'birthday', target: undefined },
      { dismissAt: undefined, key: 'odd-payload', target: undefined },
      { dismissAt: undefined, key: 'rent', target: taskTarget },
    ]);
    expect(fake.dismissed).toEqual(['over', 'rent']);
  });

  it('fails when the OS will not list delivered notifications, so the scheduler can log it', async () => {
    const fake = fakeNotifications({ presentedFails: true });
    const exit = await Effect.runPromiseExit(
      scheduledSink(fake.module).dismissDelivered(() => Effect.succeed(true)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(fake.dismissed).toEqual([]);
  });

  it('registers the invitation buttons, answering without opening the app', () => {
    const fake = fakeNotifications();
    makeIosNotificationSink(fake.module);
    expect(fake.categories).toEqual([
      {
        actions: [
          {
            buttonTitle: 'Accept',
            identifier: 'accept',
            options: { isDestructive: false, opensAppToForeground: false },
          },
          {
            buttonTitle: 'Maybe',
            identifier: 'maybe',
            options: { isDestructive: false, opensAppToForeground: false },
          },
          {
            buttonTitle: 'Decline',
            identifier: 'decline',
            options: { isDestructive: true, opensAppToForeground: false },
          },
        ],
        identifier: INVITATION_CATEGORY,
      },
    ]);
  });

  it('shows an invitation at once, with its buttons, and leaves the schedule alone', async () => {
    const fake = fakeNotifications();
    const invitation: PlannedNotification = {
      body: 'Design sync',
      dismissAt: start + 60 * 60_000,
      expiresAt: start + 60 * 60_000,
      fireAt: start - 60_000,
      key: 'invitation:acc/cal/ev',
      target: { ...target, answerEventId: 'ev' },
      title: 'Anna Lee invited you',
    };
    await Effect.runPromise(scheduledSink(fake.module).post(invitation));
    expect(fake.cancelled()).toBe(0);
    expect(fake.scheduled).toEqual([
      {
        content: {
          body: 'Design sync',
          categoryIdentifier: INVITATION_CATEGORY,
          data: {
            dismissAt: invitation.dismissAt,
            fireAt: invitation.fireAt,
            target: invitation.target,
          },
          title: 'Anna Lee invited you',
        },
        identifier: 'invitation:acc/cal/ev',
        trigger: null,
      },
    ]);
  });

  it('gives a reminder no buttons', async () => {
    const fake = fakeNotifications();
    await Effect.runPromise(scheduledSink(fake.module).post(meeting));
    expect(fake.scheduled[0]?.content).not.toHaveProperty('categoryIdentifier');
  });
});
