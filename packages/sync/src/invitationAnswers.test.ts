import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { describe } from 'vite-plus/test';
import { SyncEngine } from './engine.ts';
import { answerInvitations, readInvitationAnswer } from './invitationAnswers.ts';
import { LocalNotifications } from './localNotifications.ts';
import { EventMutations } from './mutations.ts';

const target = {
  accountId: 'acc',
  answerEventId: 'series',
  calendarId: 'work',
  eventId: 'series__1',
  kind: 'event',
  originalStartUtc: 1,
  recurringEventId: 'series',
  startUtc: 1,
};

describe('readInvitationAnswer', () => {
  it('reads a button of an invitation’s notification, and nothing else', () => {
    expect(readInvitationAnswer('accept', target)).toEqual({ response: 'accepted', target });
    expect(readInvitationAnswer('maybe', target)?.response).toBe('tentative');
    expect(readInvitationAnswer('decline', target)?.response).toBe('declined');
    // A tap on the notification itself, an unknown button, a reminder's target.
    expect(readInvitationAnswer('com.apple.UNNotificationDefaultActionIdentifier', target)).toBe(
      undefined,
    );
    expect(readInvitationAnswer('snooze', target)).toBeUndefined();
    expect(readInvitationAnswer('accept', { ...target, answerEventId: undefined })).toBeUndefined();
    expect(readInvitationAnswer('accept', { kind: 'event' })).toBeUndefined();
    expect(readInvitationAnswer('accept', undefined)).toBeUndefined();
  });
});

describe('answerInvitations', () => {
  it.effect('queues each answer to its series, syncs, then runs the notification pass', () => {
    const calls: Array<string> = [];
    const layer = Layer.mergeAll(
      Layer.mock(EventMutations, {
        respondToEvent: ({ eventId, response }) =>
          Effect.sync(() => void calls.push(`answer ${eventId} ${response}`)),
      }),
      Layer.mock(SyncEngine, { syncNow: Effect.sync(() => void calls.push('sync')) }),
      Layer.mock(LocalNotifications, { run: Effect.sync(() => void calls.push('pass')) }),
    );
    return Effect.gen(function* () {
      const answer = readInvitationAnswer('accept', target);
      expect(answer).toBeDefined();
      yield* answerInvitations(answer ? [answer] : [], '1 second');
      expect(calls).toEqual(['answer series accepted', 'sync', 'pass']);
      calls.length = 0;
      yield* answerInvitations([], '1 second');
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});
