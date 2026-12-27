import { AppleCalendarClient } from '@calendar/apple-calendar';
import {
  type Account,
  appleTwinsOf,
  type CalendarInfo,
  type CalendarRemoval,
  DEFAULT_NEW_EVENT_SETTINGS,
  errorMessage,
  isCalendarWritable,
  mirrorRefKey,
  mirrorsIssue,
  type PendingOp,
  portableCalendarRef,
} from '@calendar/core';
import { AccountRepo, CalendarRepo, PendingOpRepo } from '@calendar/db';
import { GoogleApiError, GoogleCalendarClient } from '@calendar/google';
import { Clock, Effect, Schema } from 'effect';
import { AppleCalendarEvents } from './appleCalendarEvents.ts';
import { readNewEventSettings, writeNewEventSettings } from './deviceSettings.ts';
import { SyncEngine } from './engine.ts';
import { readMirrors, withCalendarRenamed, writeMirrors } from './mirrorSettings.ts';
import { EventMutations } from './mutations.ts';
import {
  CalendarChangeError,
  googleAccountForCalendars,
  isAmbiguous,
  nameInUse,
  notAllowedToChange,
  usesOf,
} from './newCalendar.ts';

/**
 * Renaming a calendar and getting rid of one. Both go to the provider at
 * once, never through the queue: the person waits for the answer, and a
 * refusal shows where they asked.
 */

export interface CalendarTarget {
  readonly accountId: string;
  readonly calendarId: string;
}

const failed = (message: string): CalendarChangeError =>
  CalendarChangeError.make({ message, reason: 'failed' });

/** The stored calendar and its account. */
const found = ({ accountId, calendarId }: CalendarTarget) =>
  Effect.gen(function* () {
    const account = yield* (yield* AccountRepo).get(accountId);
    const calendar = (yield* (yield* CalendarRepo).list(accountId)).find(
      (candidate) => candidate.id === calendarId,
    );
    if (account === undefined || calendar === undefined) {
      return yield* failed('This calendar can no longer be found.');
    }
    return { account, calendar };
  });

/** A Google call about a calendar, its refusals in words that say what to do. */
const onGoogle = <A, E extends { readonly _tag: string }, R>(
  account: Account,
  call: Effect.Effect<A, E, R>,
) =>
  Effect.andThen(
    googleAccountForCalendars(account.id),
    call.pipe(
      Effect.mapError((error): CalendarChangeError | E => {
        if (error._tag === 'InsufficientScopeError') {
          return notAllowedToChange(account.email);
        }
        // Google names no reason of its own for a calendar the account may not change.
        return Schema.is(GoogleApiError)(error) && error.status === 403
          ? failed(`Google does not let ${account.email} change this calendar.`)
          : error;
      }),
    ),
  );

/** Whatever else went wrong, as the sentence the person reads. */
const asChangeError = <A, E, R>(effect: Effect.Effect<A, CalendarChangeError | E, R>) =>
  effect.pipe(
    Effect.mapError((error): CalendarChangeError =>
      Schema.is(CalendarChangeError)(error) ? error : failed(errorMessage(error)),
    ),
  );

/**
 * Gives a calendar of one's own another name, for everyone who sees it.
 * An Apple calendar is found again by its name (`mirrorRefKey`), so the
 * mirrors and the default calendar that name it follow. A rename that
 * would leave one of them guessing between two calendars of one name, or
 * the mirrors at odds with each other, is refused before it is made.
 */
export const renameCalendar = (target: CalendarTarget & { readonly title: string }) =>
  asChangeError(
    Effect.gen(function* () {
      const title = target.title.trim();
      const { account, calendar } = yield* found(target);
      if (title === '') {
        return yield* failed('A calendar needs a name.');
      }
      if (title === calendar.summary) {
        return;
      }
      if (calendar.removal !== 'delete') {
        return yield* failed(`“${calendar.summary}” can't be renamed.`);
      }
      const calendarRepo = yield* CalendarRepo;
      const stored = yield* calendarRepo.list(account.id);
      const apple = calendar.provider === 'apple';
      const from = portableCalendarRef(calendar, account);
      const to = from === undefined ? undefined : { ...from, title };
      const twinsNamed = (name: string) =>
        apple
          ? appleTwinsOf(calendar, name, stored).map((twin) => ({
              writable: isCalendarWritable(twin),
            }))
          : [];
      const unused = { byDefault: false, byMirror: false };
      const before = from === undefined ? unused : yield* usesOf(from);
      const after = to === undefined ? unused : yield* usesOf(to);
      // Beside a namesake a use keeps the name: whose it is is unknown.
      const beside = twinsNamed(calendar.summary);
      const follows = {
        byDefault: !isAmbiguous({ byDefault: true, byMirror: false }, beside),
        byMirror: !isAmbiguous({ byDefault: false, byMirror: true }, beside),
      };
      const uses = {
        byDefault: (before.byDefault && follows.byDefault) || after.byDefault,
        byMirror: (before.byMirror && follows.byMirror) || after.byMirror,
      };
      if (isAmbiguous(uses, twinsNamed(title))) {
        return yield* nameInUse(title);
      }
      const now = yield* Clock.currentTimeMillis;
      if (from !== undefined && to !== undefined && before.byMirror && follows.byMirror) {
        const planned = yield* readMirrors;
        const issue = mirrorsIssue(withCalendarRenamed(planned, from, to, now));
        if (issue !== undefined) {
          return yield* failed(issue);
        }
      }
      if (apple) {
        yield* (yield* AppleCalendarClient).renameCalendar({ calendarId: calendar.id, title });
      } else {
        yield* onGoogle(
          account,
          (yield* GoogleCalendarClient).patchCalendar({
            accountId: account.id,
            calendarId: calendar.id,
            summary: title,
          }),
        );
      }
      yield* calendarRepo.setSummary(account.id, calendar.id, title);
      if (from === undefined || to === undefined) {
        return;
      }
      // Asked again: the provider took a moment, and a mirror or the default
      // calendar may have been set to this one meanwhile.
      const current = yield* usesOf(from);
      if (current.byMirror && follows.byMirror) {
        const mirrors = yield* readMirrors;
        yield* writeMirrors(withCalendarRenamed(mirrors, from, to, now));
      }
      if (current.byDefault && follows.byDefault) {
        yield* writeNewEventSettings({ calendar: to });
      }
    }),
  );

/**
 * Whether the op carries an item into the calendar or out of it. Such an
 * item exists only in the queue or is held back by it (`copySource`):
 * with the calendar gone it could be lost, or have nowhere to go back to.
 */
const carriesItem = (op: PendingOp, calendar: CalendarInfo, all: ReadonlyArray<PendingOp>) => {
  const inside = (accountId: string, calendarId: string | undefined): boolean =>
    accountId === calendar.accountId && calendarId === calendar.id;
  if (op.kind === 'move') {
    return inside(op.accountId, op.calendarId) || inside(op.accountId, op.targetCalendarId);
  }
  const source = op.copySource;
  if (source === undefined) {
    return false;
  }
  return (
    (op.kind === 'create' && inside(op.accountId, op.calendarId)) ||
    (source.kind === 'appleEvent' && inside(source.event.accountId, source.event.calendarId)) ||
    (source.kind === 'held' &&
      all.some((held) => source.opIds.includes(held.id) && inside(held.accountId, held.calendarId)))
  );
};

/** The person's own choice of default calendar goes with the calendar. */
const forgetDefault = (account: Account, calendar: CalendarInfo) =>
  Effect.gen(function* () {
    const ref = portableCalendarRef(calendar, account);
    const chosen = (yield* readNewEventSettings).calendar;
    if (ref === undefined || chosen === 'lastUsed' || mirrorRefKey(chosen) !== mirrorRefKey(ref)) {
      return;
    }
    const stored = yield* (yield* CalendarRepo).list(account.id);
    if (
      calendar.provider === 'google' ||
      !appleTwinsOf(calendar, calendar.summary, stored).some(isCalendarWritable)
    ) {
      yield* writeNewEventSettings(DEFAULT_NEW_EVENT_SETTINGS);
    }
  });

/**
 * Deletes a calendar of one's own, or unsubscribes from someone else's.
 * Once the provider agreed, its queued edits, events and row go, and the
 * default calendar with it. A mirror that uses it stays and says that the
 * calendar is missing.
 *
 * Under the queue's gate: an edit on its way settles first, and none is
 * sent to a calendar that is going.
 */
export const removeCalendar = (target: CalendarTarget & { readonly mode: CalendarRemoval }) =>
  asChangeError(
    Effect.gen(function* () {
      const engine = yield* SyncEngine;
      const mutations = yield* EventMutations;
      yield* mutations.whileQueueHeld(
        Effect.gen(function* () {
          const { account, calendar } = yield* found(target);
          if (calendar.removal !== target.mode) {
            return yield* failed(
              target.mode === 'delete'
                ? `“${calendar.summary}” can't be deleted.`
                : `You can't unsubscribe from “${calendar.summary}”.`,
            );
          }
          const pendingOps = yield* PendingOpRepo;
          const queued = yield* pendingOps.listAll;
          if (queued.some((op) => carriesItem(op, calendar, queued))) {
            yield* engine.requestSyncNow;
            return yield* failed(
              `An item is still on its way to or from “${calendar.summary}”. Try again once it has synced.`,
            );
          }
          if (calendar.provider === 'apple') {
            yield* (yield* AppleCalendarClient).deleteCalendar({ calendarId: calendar.id });
          } else {
            const google = yield* GoogleCalendarClient;
            const calendarRef = { accountId: account.id, calendarId: calendar.id };
            yield* onGoogle(
              account,
              target.mode === 'delete'
                ? google.deleteCalendar(calendarRef)
                : google.unsubscribeCalendar(calendarRef),
            ).pipe(
              // Already gone, from another device: what is left is this one's.
              Effect.catchTag('NotFoundError', () => Effect.void),
            );
            yield* engine.calendarRemoved(calendarRef);
          }
          // Read again for what was changed while the provider was asked. An
          // item moved in or out meanwhile was not sent under the hold: taken
          // back, it is where the provider has it, gone with the calendar or
          // kept. A source that cannot be made again keeps its copy queued,
          // and the drain settles it once the calendar answers 404.
          yield* Effect.forEach(
            (yield* pendingOps.listAll).filter((op) => carriesItem(op, calendar, [])),
            (op) => Effect.ignore(mutations.takeBackUnsent(op.id)),
            { concurrency: 1, discard: true },
          );
          yield* Effect.forEach(
            (yield* pendingOps.listAll).filter(
              (op) =>
                op.accountId === account.id &&
                op.calendarId === calendar.id &&
                !carriesItem(op, calendar, []),
            ),
            (op) => pendingOps.remove(op.id),
            { concurrency: 1, discard: true },
          );
          yield* (yield* CalendarRepo).purge(account.id, [calendar.id]);
          yield* forgetDefault(account, calendar);
          if (calendar.provider === 'apple') {
            yield* (yield* AppleCalendarEvents).invalidate;
          }
        }),
      );
      yield* engine.requestSync;
    }),
  );
