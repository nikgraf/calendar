import {
  endsAt,
  eventNotificationTarget,
  eventsScope,
  type Invitation,
  invitationKey,
  invitationOverlaps,
  invitationWhen,
  isRecord,
  notifiesInvitations,
  overlapLine,
  type PlannedNotification,
} from '@calendar/core';
import {
  AccountRepo,
  CalendarRepo,
  DeviceSettingsRepo,
  type EventRepo,
  SyncStateRepo,
} from '@calendar/db';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import type { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { readEventNotificationSettings } from './deviceSettings.ts';
import { loadEventsInRange } from './eventsInRange.ts';
import { loadInvitationEntries } from './invitations.ts';

/**
 * Bookkeeping rows in device_settings, beside the scheduler's own: the
 * invitations already met (key → when first met), and the calendars whose
 * invitations are told (calendar → since when).
 */
const SEEN_KEY = 'localNotifications.invitationsSeen';
const TOLD_KEY = 'localNotifications.invitationCalendars';

const numberRecord = (raw: unknown): Record<string, number> =>
  isRecord(raw)
    ? Object.fromEntries(
        Object.entries(raw).filter(
          (entry): entry is [string, number] => typeof entry[1] === 'number',
        ),
      )
    : {};

const sameKeys = (a: Record<string, number>, b: Record<string, number>): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => b[key] === a[key]);
};

/** The notification for one invitation, delivered now; its buttons answer `answerEventId`. */
export const invitationNotification = (
  invitation: Invitation,
  now: number,
  timeZone: string,
): PlannedNotification => {
  const { event } = invitation;
  const overlap = overlapLine(invitation.overlaps);
  // The event's end (an all-day one's on this clock): an invitation still
  // in Notification Center after its event is over is cleared like a reminder.
  const end = endsAt(event, timeZone);
  return {
    body: [event.title, invitationWhen(event, timeZone), ...(overlap ? [overlap] : [])].join('\n'),
    dismissAt: end,
    expiresAt: end,
    fireAt: now,
    key: `invitation:${invitationKey(invitation)}`,
    target: { ...eventNotificationTarget(event), answerEventId: invitation.answerEventId },
    title: invitation.organizer ? `${invitation.organizer} invited you` : 'New invitation',
  };
};

/**
 * The invitations a pass should tell about: those it meets for the first
 * time on a shown calendar, while the switch is on. A calendar's
 * invitations are told only once its first full list is done
 * (`lastFullSyncAt`), and those that list brought are only remembered:
 * signing in, or a calendar newly shared, is no reason to hear about every
 * invitation still unanswered. Met invitations are remembered while they
 * await a reply, so one answered, deleted or over is forgotten, and one
 * that awaits a reply again later is told again. Met on a hidden calendar
 * or with the switch off, an invitation is remembered all the same:
 * showing the calendar or turning the switch on later tells nothing old.
 */
export const takeNewInvitations = (
  now: number,
  timeZone: string,
): Effect.Effect<
  ReadonlyArray<Omit<Invitation, 'overlaps'>>,
  SqlError,
  AccountRepo | CalendarRepo | DeviceSettingsRepo | EventRepo | SyncStateRepo
> =>
  Effect.gen(function* () {
    const settingsRepo = yield* DeviceSettingsRepo;
    const syncStateRepo = yield* SyncStateRepo;
    const accounts = yield* (yield* AccountRepo).list;
    const calendars = yield* (yield* CalendarRepo).list();
    const seenStored = yield* settingsRepo.get(SEEN_KEY);
    const seen = numberRecord(seenStored);
    const toldStored = yield* settingsRepo.get(TOLD_KEY);
    const told = numberRecord(toldStored);
    const settings = yield* readEventNotificationSettings;
    const on = notifiesInvitations(settings);

    // The Google calendars whose first full list is done, told from the
    // first pass that finds it so: one that had nothing awaiting a reply
    // then is told about what arrives next.
    const google = new Set(
      accounts.filter((account) => account.provider === 'google').map((account) => account.id),
    );
    const nextTold: Record<string, number> = {};
    for (const calendar of calendars.filter((candidate) => google.has(candidate.accountId))) {
      const state = yield* syncStateRepo.get(calendar.accountId, eventsScope(calendar.id));
      if (state !== null && state.lastFullSyncAt !== null) {
        const id = `${calendar.accountId}/${calendar.id}`;
        nextTold[id] = told[id] ?? now;
      }
    }

    const entries = yield* loadInvitationEntries(now, timeZone);
    const nextSeen: Record<string, number> = {};
    const fresh: Array<Omit<Invitation, 'overlaps'>> = [];
    for (const { invitation, visible } of entries) {
      const calendar = `${invitation.event.accountId}/${invitation.event.calendarId}`;
      if (nextTold[calendar] === undefined) {
        // Still on its first list: neither told nor remembered yet.
        continue;
      }
      const key = invitationKey(invitation);
      nextSeen[key] = seen[key] ?? now;
      if (told[calendar] !== undefined && seen[key] === undefined && visible && on) {
        fresh.push(invitation);
      }
    }
    if (!sameKeys(nextSeen, seen)) {
      yield* settingsRepo.set(SEEN_KEY, nextSeen);
    }
    if (!sameKeys(nextTold, told)) {
      yield* settingsRepo.set(TOLD_KEY, nextTold);
    }
    return fresh;
  });

/**
 * One pass's invitation notifications: each new invitation
 * (`takeNewInvitations`) with what it collides with, ready for the sink.
 */
export const loadInvitationNotifications = (
  now: number,
  timeZone: string,
): Effect.Effect<
  ReadonlyArray<PlannedNotification>,
  SqlError,
  AccountRepo | AppleCalendarEvents | CalendarRepo | DeviceSettingsRepo | EventRepo | SyncStateRepo
> =>
  Effect.gen(function* () {
    const fresh = yield* takeNewInvitations(now, timeZone);
    if (fresh.length === 0) {
      return [];
    }
    const accounts = yield* (yield* AccountRepo).list;
    const emails = new Map(accounts.map((account) => [account.id, account.email] as const));
    return yield* Effect.forEach(
      fresh,
      (invitation) =>
        Effect.map(
          loadEventsInRange(invitation.event.startUtc, invitation.event.endUtc),
          (events) =>
            invitationNotification(
              { ...invitation, overlaps: invitationOverlaps(invitation, events, emails) },
              now,
              timeZone,
            ),
        ),
      { concurrency: 1 },
    );
  });
