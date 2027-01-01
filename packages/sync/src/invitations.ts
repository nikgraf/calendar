import {
  appleInvitations,
  awaitsReply,
  type EventRecord,
  type Invitation,
  invitationOrganizer,
  invitationOverlaps,
  isOver,
  nextOccurrence,
  DAY_MS,
} from '@calendar/core';
import { AccountRepo, CalendarRepo, EventRepo } from '@calendar/db';
import { Effect } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { loadEventsInRange } from './eventsInRange.ts';

/** An invitation awaiting a reply, before its overlaps are read, and whether its calendar is shown. */
export interface InvitationEntry {
  readonly invitation: Omit<Invitation, 'overlaps'>;
  /** Shown on this device: the list and the notifications take only these. */
  readonly visible: boolean;
}

/** A calendar's identity across accounts. */
const key = (accountId: string, calendarId: string) => `${accountId}/${calendarId}`;

/**
 * How far ahead Apple Calendar is read for invitations: EventKit answers a
 * range, the list is read again each minute, and on the Mac every event in
 * it crosses the helper's pipe. Calendar's own invitation list has the rest.
 */
const APPLE_HORIZON_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * Every invitation still awaiting the user's reply on the accounts'
 * primary Google calendars, not over on `timeZone`'s clock, soonest first.
 * A series counts once: its master is the invitation, shown by its next
 * occurrence, and its exceptions are left to it; an occurrence whose
 * series is not stored here stands on its own and is answered by its own
 * id.
 */
export const loadInvitationEntries = (
  now: number,
  timeZone: string,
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
    const primary = new Set(
      calendars
        .filter((calendar) => calendar.isPrimary)
        .map((calendar) => key(calendar.accountId, calendar.id)),
    );
    const shown = new Set(
      calendars
        .filter((calendar) => calendar.isVisible)
        .map((calendar) => key(calendar.accountId, calendar.id)),
    );
    // An all-day end is stored as UTC midnight, which can be a day off by a clock.
    const candidates = yield* eventRepo.listAwaitingReply(now - DAY_MS);
    const rows = candidates.filter((row) => {
      const email = google.get(row.accountId);
      return (
        email !== undefined &&
        awaitsReply(row, {
          accountEmail: email,
          primary: primary.has(key(row.accountId, row.calendarId)),
        })
      );
    });
    const entries: Array<InvitationEntry> = [];
    const added = new Set<string>();
    // The series among the candidates, which show themselves by their next occurrence.
    const series = new Set(
      rows
        .filter((row) => row.recurrence !== undefined)
        .map((row) => key(row.accountId, `${row.calendarId}/${row.id}`)),
    );
    const add = (answered: EventRecord, shownOccurrence: EventRecord) => {
      const id = key(answered.accountId, `${answered.calendarId}/${answered.id}`);
      if (added.has(id)) {
        return;
      }
      added.add(id);
      entries.push({
        invitation: {
          answerEventId: answered.id,
          event: shownOccurrence,
          organizer: invitationOrganizer(answered),
          repeats: answered.recurrence !== undefined,
        },
        visible: shown.has(key(answered.accountId, answered.calendarId)),
      });
    };
    // Soonest first, so an invitation met twice is shown by its soonest.
    for (const row of [...rows].sort((a, b) => a.startUtc - b.startUtc)) {
      if (row.recurrence !== undefined) {
        const overrides = yield* eventRepo.listOverrides(row.accountId, row.calendarId, row.id);
        const next = nextOccurrence(row, overrides, now, timeZone);
        if (next) {
          add(row, next);
        }
      } else if (isOver(row, now, timeZone)) {
        continue;
      } else if (row.recurringEventId === undefined) {
        add(row, row);
      } else if (!series.has(key(row.accountId, `${row.calendarId}/${row.recurringEventId}`))) {
        // Its series is not among the candidates: not stored (an invitation
        // to this occurrence alone, answered by itself), or over by its rule
        // while this occurrence was moved past its end (answered for the
        // series, while the series still awaits a reply).
        const master = yield* eventRepo.getById(
          row.accountId,
          row.calendarId,
          row.recurringEventId,
        );
        if (master === null) {
          add(row, row);
        } else if (
          awaitsReply(master, {
            accountEmail: google.get(row.accountId),
            primary: primary.has(key(row.accountId, row.calendarId)),
          })
        ) {
          add(master, row);
        }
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
  timeZone: string,
): Effect.Effect<
  ReadonlyArray<Invitation>,
  SqlError,
  AccountRepo | AppleCalendarEvents | CalendarRepo | EventRepo
> =>
  Effect.gen(function* () {
    const google = (yield* loadInvitationEntries(now, timeZone))
      .filter((entry) => entry.visible)
      .map((entry) => entry.invitation);
    // Apple Calendar's, answered in Apple's own UI: read through EventKit
    // (shown calendars only) for the months ahead, from a day back for the
    // all-day ends stored as UTC midnight.
    const appleEvents = yield* (yield* AppleCalendarEvents).eventsInRange(
      now - DAY_MS,
      now + APPLE_HORIZON_MS,
    );
    const entries = [...google, ...appleInvitations(appleEvents, now, timeZone)].sort(
      (a, b) => a.event.startUtc - b.event.startUtc,
    );
    const accounts = yield* (yield* AccountRepo).list;
    const emails = new Map(accounts.map((account) => [account.id, account.email] as const));
    return yield* Effect.forEach(
      entries,
      (invitation) =>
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
