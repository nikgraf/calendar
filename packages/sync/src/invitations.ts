import {
  awaitsReply,
  type EventRecord,
  type Invitation,
  invitationOrganizer,
  invitationOverlaps,
  nextOccurrence,
} from '@calendar/core';
import { AccountRepo, CalendarRepo, EventRepo } from '@calendar/db';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import type { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { loadEventsInRange } from './eventsInRange.ts';

/** An invitation awaiting a reply, before its overlaps are read, and whether its calendar is shown. */
export interface InvitationEntry {
  readonly invitation: Omit<Invitation, 'overlaps'>;
  /** Shown on this device: the list and the notifications take only these. */
  readonly visible: boolean;
}

/**
 * Every invitation still awaiting the user's reply, on every Google
 * calendar, soonest first. A series counts once: its master is the
 * invitation, shown by its next occurrence, and its exceptions are left
 * to it; an occurrence whose series is not stored here stands on its
 * own and is answered by its own id.
 */
export const loadInvitationEntries = (
  now: number,
): Effect.Effect<
  ReadonlyArray<InvitationEntry>,
  SqlError,
  AccountRepo | CalendarRepo | EventRepo
> =>
  Effect.gen(function* () {
    const eventRepo = yield* EventRepo;
    const accounts = yield* (yield* AccountRepo).list;
    const google = new Map(
      accounts
        .filter((account) => account.provider === 'google')
        .map((account) => [account.id, account.email] as const),
    );
    const calendars = yield* (yield* CalendarRepo).list();
    const shown = new Set(
      calendars
        .filter((calendar) => calendar.isVisible)
        .map((calendar) => `${calendar.accountId}/${calendar.id}`),
    );
    const rows = (yield* eventRepo.listAwaitingReply(now)).filter((row) => {
      const email = google.get(row.accountId);
      return email !== undefined && awaitsReply(row, email);
    });
    const entries: Array<InvitationEntry> = [];
    const add = (answered: EventRecord, shownOccurrence: EventRecord) =>
      entries.push({
        invitation: {
          answerEventId: answered.id,
          event: shownOccurrence,
          organizer: invitationOrganizer(answered),
          repeats: answered.recurrence !== undefined,
        },
        visible: shown.has(`${answered.accountId}/${answered.calendarId}`),
      });
    for (const row of rows) {
      if (row.recurrence !== undefined) {
        const overrides = yield* eventRepo.listOverrides(row.accountId, row.calendarId, row.id);
        const next = nextOccurrence(row, overrides, now);
        if (next) {
          add(row, next);
        }
      } else if (
        row.recurringEventId === undefined ||
        (yield* eventRepo.getById(row.accountId, row.calendarId, row.recurringEventId)) === null
      ) {
        add(row, row);
      }
    }
    return entries.sort((a, b) => a.invitation.event.startUtc - b.invitation.event.startUtc);
  });

/**
 * The invitations the calendar shows: those on shown calendars, each with
 * the events it collides with (`invitationOverlaps`, Apple Calendar's
 * included).
 */
export const loadInvitations = (
  now: number,
): Effect.Effect<
  ReadonlyArray<Invitation>,
  SqlError,
  AccountRepo | AppleCalendarEvents | CalendarRepo | EventRepo
> =>
  Effect.gen(function* () {
    const entries = (yield* loadInvitationEntries(now)).filter((entry) => entry.visible);
    const accounts = yield* (yield* AccountRepo).list;
    const emails = new Map(accounts.map((account) => [account.id, account.email] as const));
    return yield* Effect.forEach(
      entries,
      ({ invitation }) =>
        Effect.map(
          loadEventsInRange(invitation.event.startUtc, invitation.event.endUtc),
          (events): Invitation => ({
            ...invitation,
            overlaps: invitationOverlaps(invitation, events, emails),
          }),
        ),
      { concurrency: 1 },
    );
  });
