import {
  type AppleCalendarClientShape,
  type AppleCalendarError,
  type AppleSeries,
  appleSeriesId,
  draftToEventWrite,
  type EventWrite,
  isNotFound,
  mapAppleEvent,
  type Span,
  toEventWrite,
} from '@calendar/apple-calendar';
import {
  applyWallClockDelta,
  type EventReminders,
  isMarkedPrivate,
  kindSwitchedSeries,
  normalizeHexColor,
  toRRuleLines,
  toStructuredRules,
} from '@calendar/core';
import type { AccountRepoShape, CalendarRepoShape } from '@calendar/db';
import { Clock, Effect } from 'effect';
import type { AppleCalendarEventsShape } from './appleCalendarEvents.ts';
import { deviceTimeZone } from './appleCalendarEvents.ts';
import { findAppleOccurrence, hasAppleChangedOccurrence } from './appleOccurrence.ts';
import {
  type EventMutationsShape,
  EventNotFoundError,
  InvalidColorError,
  RecurringAllDaySwitchError,
  RecurringEditUnsupportedError,
  type UpdateEventParams,
  UnsupportedForProviderError,
} from './mutationTypes.ts';

/**
 * The rule part of an edit as the bridge takes it: null clears the series,
 * lines convert to structured rules — or are refused when EventKit cannot
 * hold a part (an EXDATE, a BYHOUR), never silently narrowed.
 */
const ruleWrite = (
  changes: UpdateEventParams['changes'],
  first: { readonly isAllDay: boolean; readonly timeZone?: string | undefined },
): Effect.Effect<Pick<EventWrite, 'recurrence'>, UnsupportedForProviderError> =>
  Effect.gen(function* () {
    if (changes.recurrence === undefined) {
      return {};
    }
    if (changes.recurrence === null) {
      return { recurrence: null };
    }
    const converted = toStructuredRules(
      changes.recurrence,
      first.isAllDay,
      first.timeZone ?? deviceTimeZone(),
    );
    if (converted.unsupported.length > 0) {
      return yield* UnsupportedForProviderError.make({
        field: `recurrence (${converted.unsupported.join(', ')})`,
        provider: 'apple',
      });
    }
    return { recurrence: converted.rules };
  });

/**
 * The Apple Calendar half of the event mutations. EventKit is local and
 * synchronous, so — like Reminders — there is no optimistic row and no
 * pending op: each call writes EventKit and is done. Unlike Reminders
 * nothing is mirrored either (Apple events are read through), so a write
 * ends by invalidating the event views instead.
 *
 * Recurring scopes map onto EventKit's spans: `instance` saves one
 * occurrence with `thisEvent` (EventKit detaches it), `following` saves
 * the occurrence with `futureEvents` (EventKit splits the series there),
 * `series` saves the series itself — named by its id alone — with
 * `futureEvents`. The client finds an occurrence by its series and slot,
 * changed on its own or not (`withSeriesIdentity`).
 */
export interface AppleEventMutationDeps {
  readonly accountRepo: AccountRepoShape;
  readonly appleEvents: AppleCalendarEventsShape;
  readonly calendarRepo: CalendarRepoShape;
  readonly client: AppleCalendarClientShape;
}

export type AppleEventMutations = Pick<
  EventMutationsShape,
  | 'createEvent'
  | 'deleteEvent'
  | 'deleteRecurring'
  | 'respondToEvent'
  | 'setCalendarColor'
  | 'updateEvent'
  | 'updateRecurring'
> & {
  /**
   * Deletes one occurrence the caller itself just read with
   * `findAppleOccurrence` (a conversion, before it made its copy):
   * `deleteRecurring`'s instance delete without a second look. Gone since
   * that read is done.
   */
  readonly deleteFoundOccurrence: (params: {
    readonly accountId: string;
    readonly masterId: string;
    readonly originalStartUtc: number;
  }) => Effect.Effect<void, AppleCalendarError>;
  /** Re-homes a single event or a whole series inside the EventKit store. */
  readonly moveWithin: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly id: string;
  }) => Effect.Effect<void, AppleCalendarError>;
};

/** Guests cannot be written through EventKit — never drop them silently. */
const rejectGuests = (changes: UpdateEventParams['changes']) =>
  changes.attendees === undefined
    ? Effect.void
    : Effect.fail(UnsupportedForProviderError.make({ field: 'attendees', provider: 'apple' }));

/**
 * EventKit alarms are explicit popups: no "calendar default" and no
 * email. Either would be dropped silently by the bridge, so refuse.
 */
const rejectUnsupportedReminders = (reminders: EventReminders | undefined) =>
  reminders === undefined
    ? Effect.void
    : reminders.useDefault
      ? Effect.fail(
          UnsupportedForProviderError.make({ field: 'reminders.useDefault', provider: 'apple' }),
        )
      : reminders.overrides.some((override) => override.method === 'email')
        ? Effect.fail(
            UnsupportedForProviderError.make({ field: 'reminders.email', provider: 'apple' }),
          )
        : Effect.void;

/**
 * A delete of something EventKit no longer has has nothing left to do.
 * True of a delete by id. A delete by slot also answers "not found" for an
 * occurrence that is still there but that the client cannot find (changed
 * on its own, its identifier out of date, far from its slot), so it is
 * wrapped only after a read found the occurrence (`deleteRecurring`,
 * `deleteFoundOccurrence`).
 */
const goneIsDone = (effect: Effect.Effect<void, AppleCalendarError>) =>
  Effect.catchTag(effect, 'AppleCalendarRequestError', (error) =>
    isNotFound(error)
      ? // The answer, not the message: only it says which one is gone.
        Effect.logWarning('apple calendar delete: already gone', { answer: error.answer })
      : Effect.fail(error),
  );

const record = (json: Parameters<typeof mapAppleEvent>[0]) =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    mapAppleEvent(json, { deviceTimeZone: deviceTimeZone(), now }),
  );

export const makeAppleEventMutations = (deps: AppleEventMutationDeps): AppleEventMutations => {
  const { accountRepo, appleEvents, calendarRepo, client } = deps;

  /** Lost access mid-flight: flag the account so the UI offers the way back. */
  const flagAccessLoss =
    (accountId: string) =>
    <A, E extends { readonly _tag: string }, R>(
      effect: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> =>
      Effect.tapError(effect, (error) =>
        error._tag === 'AppleCalendarAccessError'
          ? Effect.ignore(accountRepo.setStatus(accountId, 'reauth_required'))
          : Effect.void,
      );

  /** Every committed write repaints the views that read EventKit live. */
  const thenInvalidate = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.tap(effect, () => appleEvents.invalidate);

  /**
   * What a series-wide or this-and-following switch of kind writes: for
   * the series, its first occurrence's day as the other kind with the
   * rule's bound rewritten (`kindSwitchedSeries`); for a split, the edit's
   * own times, and the rewritten bound when the rule has one (a COUNT is
   * EventKit's to split). A rule edited in the same save replaces the
   * series' own, read as the kind it switches to. Refused while an occurrence was changed on its
   * own: EventKit switches it too but leaves it off its slot, drawn twice
   * or at midnight (simulator).
   */
  const appleKindSwitch = (
    series: AppleSeries,
    changes: UpdateEventParams['changes'],
    masterId: string,
    slotUtc: number,
  ) =>
    Effect.gen(function* () {
      const first = series.first;
      const zone = first.timeZone ?? deviceTimeZone();
      // A rule edited in the same save is the editor's, already written
      // for the kind it switches to: it replaces the series' own.
      const edited = changes.recurrence !== undefined;
      const switched = kindSwitchedSeries(
        {
          endDate: first.endDate,
          endUtc: first.endUtc,
          isAllDay: first.isAllDay,
          recurrence: edited ? [] : toRRuleLines(series.rules, first.isAllDay),
          startDate: first.startDate,
          startTimeZone: zone,
          startUtc: first.startUtc,
        },
        changes,
      );
      if (switched === undefined) {
        return yield* RecurringAllDaySwitchError.make({
          eventId: masterId,
          reason: 'ruleDatesOrHours',
        });
      }
      const now = yield* Clock.currentTimeMillis;
      if (yield* hasAppleChangedOccurrence(client, first, Math.max(now, slotUtc))) {
        return yield* RecurringAllDaySwitchError.make({
          eventId: masterId,
          reason: 'changedOccurrences',
        });
      }
      const target = { isAllDay: switched.isAllDay, timeZone: switched.startTimeZone };
      const rules = yield* ruleWrite(
        edited ? changes : { recurrence: switched.recurrence },
        target,
      );
      const bounded =
        edited ||
        series.rules.some((rule) => rule.untilDate !== undefined || rule.untilUtc !== undefined);
      const timed: EventWrite = switched.isAllDay
        ? {}
        : { timeZone: changes.startTimeZone ?? switched.startTimeZone ?? zone };
      const seriesWrite: EventWrite = switched.isAllDay
        ? {
            endDate: switched.endDate,
            isAllDay: true,
            startDate: switched.startDate,
            ...rules,
          }
        : {
            endUtc: switched.endUtc,
            isAllDay: false,
            startUtc: switched.startUtc,
            ...timed,
            ...rules,
          };
      return { following: { ...timed, ...(bounded ? rules : {}) }, series: seriesWrite };
    });

  return {
    createEvent: (draft) =>
      Effect.gen(function* () {
        if (draft.attendees !== undefined && draft.attendees.length > 0) {
          return yield* UnsupportedForProviderError.make({ field: 'attendees', provider: 'apple' });
        }
        if (isMarkedPrivate(draft)) {
          return yield* UnsupportedForProviderError.make({
            field: 'visibility',
            provider: 'apple',
          });
        }
        yield* rejectUnsupportedReminders(draft.reminders);
        const converted = draftToEventWrite(draft, deviceTimeZone());
        if (converted._tag === 'unsupported') {
          return yield* UnsupportedForProviderError.make({
            field: `recurrence (${converted.parts.join(', ')})`,
            provider: 'apple',
          });
        }
        const created = yield* client.create({
          calendarId: draft.calendarId,
          event: converted.write,
        });
        return yield* record(created);
      }).pipe(thenInvalidate, flagAccessLoss(draft.accountId)),

    deleteEvent: ({ accountId, eventId }) =>
      goneIsDone(client.delete({ ref: { id: eventId }, span: 'thisEvent' })).pipe(
        thenInvalidate,
        flagAccessLoss(accountId),
      ),

    deleteFoundOccurrence: ({ accountId, masterId, originalStartUtc }) =>
      goneIsDone(
        client.delete({ ref: { id: masterId, originalStartUtc }, span: 'thisEvent' }),
      ).pipe(thenInvalidate, flagAccessLoss(accountId)),

    deleteRecurring: ({ accountId, masterId, originalStartUtc, scope }) =>
      (scope === 'series'
        ? // The series' identifier alone names the series: EventKit answers
          // its first occurrence as the rule draws it, and removing that with
          // futureEvents takes every occurrence, the changed ones included.
          goneIsDone(client.delete({ ref: { id: appleSeriesId(masterId) }, span: 'futureEvents' }))
        : Effect.gen(function* () {
            // A delete by slot answers "not found" for an occurrence that is
            // gone and for one the client cannot find although it is still
            // drawn — which must not read as "already gone". Look first, as
            // far as the delete does; a miss is refused, whatever its reason.
            const ref = { id: masterId, originalStartUtc };
            if ((yield* findAppleOccurrence(client, ref)) === undefined) {
              return yield* EventNotFoundError.make({ eventId: masterId });
            }
            // Removed elsewhere since that read: nothing left to do.
            yield* goneIsDone(
              client.delete({ ref, span: scope === 'instance' ? 'thisEvent' : 'futureEvents' }),
            );
          })
      ).pipe(thenInvalidate, flagAccessLoss(accountId)),

    moveWithin: ({ accountId, calendarId, id }) =>
      Effect.asVoid(client.move({ calendarId, id })).pipe(
        thenInvalidate,
        flagAccessLoss(accountId),
      ),

    respondToEvent: () =>
      Effect.fail(UnsupportedForProviderError.make({ field: 'rsvp', provider: 'apple' })),

    setCalendarColor: ({ accountId, calendarId, colorHex }) =>
      Effect.gen(function* () {
        const normalized = normalizeHexColor(colorHex);
        if (!normalized) {
          return yield* InvalidColorError.make({ colorHex });
        }
        yield* client.setColor({ calendarId, colorHex: normalized });
        // The next calendar pass re-reads the color anyway; this shows it now.
        yield* Effect.ignore(calendarRepo.setColor(accountId, calendarId, normalized));
      }).pipe(thenInvalidate, flagAccessLoss(accountId)),

    updateEvent: ({ accountId, changes, eventId }) =>
      Effect.gen(function* () {
        yield* rejectGuests(changes);
        yield* rejectUnsupportedReminders(changes.reminders);
        if (changes.recurrence !== undefined) {
          // A single event does not become a series through an update.
          return yield* RecurringEditUnsupportedError.make({ eventId });
        }
        yield* client.update({
          changes: toEventWrite(changes),
          ref: { id: eventId },
          span: 'thisEvent',
        });
      }).pipe(thenInvalidate, flagAccessLoss(accountId)),

    updateRecurring: ({ accountId, changes, masterId, originalStartUtc, scope }) =>
      Effect.gen(function* () {
        yield* rejectGuests(changes);
        yield* rejectUnsupportedReminders(changes.reminders);
        if (scope === 'instance' && changes.recurrence !== undefined) {
          // One occurrence cannot carry its own rule.
          return yield* RecurringEditUnsupportedError.make({ eventId: masterId });
        }
        if (scope === 'instance') {
          const ref = { id: masterId, originalStartUtc };
          // Read against the occurrence's own kind: one switched on its
          // own before is the other kind than its series.
          const current =
            changes.isAllDay === undefined ? undefined : yield* findAppleOccurrence(client, ref);
          const switches = current !== undefined && changes.isAllDay !== current.isAllDay;
          // Only an occurrence turning timed takes the edit's zone: a timed
          // one keeps its own (floating, or another zone), as on Google.
          const write: EventWrite = {
            ...toEventWrite(changes),
            ...(switches && changes.isAllDay === false
              ? { timeZone: changes.startTimeZone ?? deviceTimeZone() }
              : {}),
          };
          yield* client.update({ changes: write, ref, span: 'thisEvent' });
          if (switches) {
            // EventKit detaches the occurrence and lands the switch a day
            // long, or shifted by the zone's offset; written again, the
            // detached occurrence takes it (simulator, both ways).
            yield* client.update({ changes: write, ref, span: 'thisEvent' });
          }
          return;
        }
        // A rule edit needs the series: its kind and zone shape the rules,
        // and so does a switch of kind.
        const series =
          scope === 'series' || changes.isAllDay !== undefined || changes.recurrence !== undefined
            ? yield* client.series({ id: appleSeriesId(masterId) })
            : undefined;
        const switchesKind =
          series !== undefined &&
          changes.isAllDay !== undefined &&
          changes.isAllDay !== series.first.isAllDay;
        const switched =
          switchesKind && series
            ? yield* appleKindSwitch(series, changes, masterId, originalStartUtc)
            : undefined;
        if (scope !== 'series' || !series) {
          // A switch carries the edited rule, read as the kind it switches to.
          const rule = series && !switched ? yield* ruleWrite(changes, series.first) : {};
          yield* client.update({
            changes: {
              ...toEventWrite(changes),
              ...(switched ? switched.following : {}),
              ...rule,
            },
            ref: { id: masterId, originalStartUtc },
            span: 'futureEvents',
          });
          return;
        }
        // The whole series: write the series itself with futureEvents.
        // A time edit made on some occurrence shifts the series start by
        // that occurrence's wall-clock delta (DST-safe), exactly like the
        // Google series path; all-day series take non-time fields only (the
        // editor and the agent gateway refuse a new date before it gets here:
        // an EventKit slot is a device-local midnight, so only they know the
        // date the occurrence showed). A switch of kind keeps the series'
        // days (`kindSwitchedSeries`).
        const first = series.first;
        const {
          endDate: _endDate,
          endUtc,
          isAllDay: _isAllDay,
          startDate: _startDate,
          startUtc,
          ...rest
        } = changes;
        let write: EventWrite = {
          ...toEventWrite(rest),
          ...(switched ? {} : yield* ruleWrite(changes, first)),
        };
        if (switched) {
          write = { ...write, ...switched.series };
        } else if (!first.isAllDay && startUtc !== undefined) {
          const zone = first.timeZone ?? deviceTimeZone();
          const shifted = applyWallClockDelta(first.startUtc, zone, originalStartUtc, startUtc);
          const duration = endUtc === undefined ? first.endUtc - first.startUtc : endUtc - startUtc;
          write = { ...write, endUtc: shifted + duration, startUtc: shifted };
        }
        // By the series' id alone, never by the first occurrence's slot:
        // that occurrence may have been changed or deleted on its own, and
        // the id still answers the series.
        yield* client.update({
          changes: write,
          ref: { id: first.id },
          span: 'futureEvents' satisfies Span,
        });
      }).pipe(thenInvalidate, flagAccessLoss(accountId)),
  };
};
