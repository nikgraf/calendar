import {
  type AttendeeInput,
  canSplitRecurrence,
  switchesKindAsWhole,
  type EventDraft,
  type EventRecord,
  isAppleCalendarAccount,
  isCalendarWritable,
  type RecurringScope,
  toZonedDateTime,
} from '@calendar/core';
import { EventMutations, type UpdateEventParams } from '@calendar/sync';
import { Effect } from 'effect';
import type { ToolInput } from '../contract.ts';
import { otherGuests, toEventDto } from '../dto.ts';
import { recurringSplitError } from '../errors.ts';
import { type AgentPolicy, decideWrite } from '../policy.ts';
import {
  invalid,
  MAX_GUESTS,
  MAX_LOCATION,
  MAX_NOTES,
  MAX_RECURRENCE_LINE,
  MAX_RECURRENCE_LINES,
  MAX_TITLE,
  checkText,
} from './limits.ts';
import { type Directory, resolveCalendar, type ResolvedEvent, resolveEvent } from '../resolve.ts';
import {
  calendarLine,
  changeLine,
  describeWhen,
  guestsLine,
  peopleLine,
  scopeLine,
  summarize,
  textLine,
  titled,
} from '../summary.ts';
import { createTimes, type EventTimes, type ExistingTimes, updateTimes } from '../times.ts';
import type { WritePlan } from './plan.ts';

// Printable ASCII only: a look-alike "＠" or an invisible character must
// not make one address read as another in the approval dialog.
const EMAIL =
  /^[\u0021-\u003F\u0041-\u007E]+@[\u0021-\u003F\u0041-\u007E]+\.[\u0021-\u003F\u0041-\u007E]+$/u;
// One RFC 5545 line, start to end: no line break may smuggle a second one in.
const RECURRENCE_LINE = /^(?:RRULE|EXRULE|RDATE|EXDATE)[:;][\u0020-\u007E]*$/u;

/** Trimmed, de-duplicated guests; fails on anything that is not an address. */
const guestList = (
  attendees: ReadonlyArray<{ readonly email: string; readonly name?: string | undefined }>,
) =>
  Effect.gen(function* () {
    if (attendees.length > MAX_GUESTS) {
      return yield* invalid(`At most ${MAX_GUESTS} guests per event.`);
    }
    const seen = new Map<string, AttendeeInput>();
    for (const attendee of attendees) {
      yield* checkText('A guest name', attendee.name, MAX_TITLE);
      const email = attendee.email.trim();
      if (!EMAIL.test(email)) {
        return yield* invalid(`"${attendee.email}" is not an email address.`);
      }
      const name = attendee.name?.trim();
      seen.set(email.toLowerCase(), { ...(name ? { displayName: name } : {}), email });
    }
    return [...seen.values()];
  });

/** The stored (exclusive-end) time fields of a draft or a change set. */
const timeFields = (times: EventTimes) =>
  times.isAllDay
    ? {
        endDate: times.endDate,
        endUtc: times.endUtc,
        startDate: times.startDate,
        startUtc: times.startUtc,
      }
    : { endUtc: times.endUtc, startUtc: times.startUtc };

/**
 * What a write with this scope really lands on, and everyone it reaches.
 *
 * `written` is the event whose text and guest list the mutation works
 * from — and so what a summary must show: the occurrence itself for a
 * change to one occurrence, but the series master for a series-wide or
 * "following" change (which ignores what a moved occurrence says about
 * itself). `guests` are the people who get mail: the written event's, the
 * master's whenever the series is touched, and those of every other
 * exception the scope rewrites or cancels.
 */
const reachOf = (
  resolved: ResolvedEvent,
  scope: RecurringScope,
  ownEmail: string | undefined,
): { readonly guests: ReadonlyArray<string>; readonly written: EventRecord } => {
  const { exceptions, record, ref, series } = resolved;
  if (ref.kind === 'event' || scope === 'instance' || !series) {
    return {
      guests: [
        ...new Set(otherGuests(record, ownEmail).map((guest) => guest.email.toLowerCase())),
      ].sort(),
      written: record,
    };
  }
  // EventKit applies "this and following" from the occurrence itself;
  // everything else works from the master.
  const written =
    scope === 'following' && isAppleCalendarAccount({ id: ref.accountId }) ? record : series;
  const affected = (exceptions ?? []).filter(
    (exception) =>
      scope === 'series' ||
      (exception.originalStartUtc ?? exception.startUtc) >= ref.originalStartUtc,
  );
  return {
    guests: [
      ...new Set(
        [written, series, ...affected]
          .flatMap((event) => otherGuests(event, ownEmail))
          .map((guest) => guest.email.toLowerCase()),
      ),
    ].sort(),
    written,
  };
};

export const planCreateEvent = (
  policy: AgentPolicy,
  directory: Directory,
  input: ToolInput<'create_event'>,
) =>
  Effect.gen(function* () {
    const granted = yield* resolveCalendar(directory, input.calendar);
    const title = input.title.trim();
    if (title === '') {
      return yield* invalid('title must not be empty.');
    }
    yield* checkText('title', title, MAX_TITLE);
    yield* checkText('description', input.description, MAX_NOTES);
    yield* checkText('location', input.location, MAX_LOCATION);
    const times = createTimes(input, directory.timeZone);
    if (!times.ok) {
      return yield* invalid(times.message);
    }
    const attendees = yield* guestList(input.attendees ?? []);
    const recurrence = input.recurrence ?? [];
    if (
      recurrence.length > MAX_RECURRENCE_LINES ||
      recurrence.some((line) => line.length > MAX_RECURRENCE_LINE || !RECURRENCE_LINE.test(line))
    ) {
      return yield* invalid('recurrence lines must be RFC 5545 lines such as RRULE:FREQ=WEEKLY.');
    }
    const { calendar } = granted;
    const draft: EventDraft = {
      accountId: calendar.accountId,
      ...(attendees.length > 0 ? { attendees } : {}),
      calendarId: calendar.id,
      ...(input.description ? { description: input.description } : {}),
      isAllDay: times.value.isAllDay,
      ...(input.location?.trim() ? { location: input.location.trim() } : {}),
      ...(recurrence.length > 0 ? { recurrence } : {}),
      ...(times.value.isAllDay ? {} : { startTimeZone: times.value.startTimeZone }),
      ...timeFields(times.value),
      title,
    };
    const plan = {
      decision: decideWrite({
        guests: policy.guests,
        level: granted.level,
        providerWritable: isCalendarWritable(calendar),
        touchesGuests: attendees.length > 0,
      }),
      run: Effect.gen(function* () {
        const record = yield* (yield* EventMutations).createEvent(draft);
        return { event: toEventDto(record, directory.timeZone), status: 'done' as const };
      }),
      summary: summarize(titled('Create', 'event', title), [
        calendarLine(calendar.summary, directory.accountLabel(calendar.accountId)),
        `When: ${describeWhen(times.value, directory.timeZone)}`,
        recurrence.length > 0 && `Repeats: ${recurrence.join(' ')}`,
        attendees.length > 0 &&
          `${guestsLine(attendees.map((guest) => guest.email))} — they will be emailed an invitation`,
        draft.location !== undefined && textLine('Location', draft.location),
        draft.description !== undefined && textLine('Notes', draft.description),
      ]),
      what: 'Calendar',
    } satisfies WritePlan<EventMutations>;
    return plan;
  });

/**
 * Whether new times of the other kind keep an occurrence on the day it
 * has. Turning all-day: its day as the user sees it (`timeZone`), the day
 * the editor holds too; the series then keeps its days in its own zone
 * (`kindSwitchedSeries`). Turning timed: the start's day in the zone it
 * is given in, which the mutation puts that time of day on.
 */
const keepsDay = (times: EventTimes, base: ExistingTimes, timeZone: string): boolean =>
  times.isAllDay
    ? times.startDate === dayIn(base.startUtc, timeZone)
    : dayIn(times.startUtc, times.startTimeZone) === base.startDate;

/** `YYYY-MM-DD` of an instant in a zone. */
const dayIn = (utc: number, timeZone: string): string =>
  toZonedDateTime(utc, timeZone).toPlainDate().toString();

/** An update_event request's fields, checked: undefined leaves that field as it is. */
interface CheckedUpdate {
  readonly attendees: ReadonlyArray<AttendeeInput> | undefined;
  readonly times: EventTimes | undefined;
  readonly title: string | undefined;
}

/**
 * An update_event request's fields, checked against the times the change
 * starts from: fails on the first one the write cannot take.
 */
const checkUpdate = (
  input: ToolInput<'update_event'>,
  ref: ResolvedEvent['ref'],
  scope: RecurringScope,
  base: ExistingTimes,
  timeZone: string,
) =>
  Effect.gen(function* () {
    const times = updateTimes(input, base, timeZone);
    if (!times.ok) {
      return yield* invalid(times.message);
    }
    const title = input.title?.trim();
    if (title === '') {
      return yield* invalid('title must not be empty.');
    }
    yield* checkText('title', title, MAX_TITLE);
    yield* checkText('description', input.description, MAX_NOTES);
    yield* checkText('location', input.location, MAX_LOCATION);
    const attendees = input.attendees === undefined ? undefined : yield* guestList(input.attendees);
    if (
      times.value === undefined &&
      title === undefined &&
      attendees === undefined &&
      input.description === undefined &&
      input.location === undefined
    ) {
      return yield* invalid('Nothing to change: send at least one field besides ref.');
    }
    const switches = times.value !== undefined && times.value.isAllDay !== base.isAllDay;
    if (
      ref.kind === 'occurrence' &&
      scope !== 'instance' &&
      switches &&
      times.value?.isAllDay === true &&
      !base.isAllDay &&
      dayIn(base.startUtc, base.startTimeZone ?? timeZone) !== dayIn(base.startUtc, timeZone)
    ) {
      // Turned all-day, the series keeps its own zone's days
      // (`kindSwitchedSeries`): the approval would name another day.
      return yield* invalid(
        'In its own time zone this repeating event falls on other days than the user sees, so it turns all-day one occurrence at a time (scope "instance").',
      );
    }
    if (
      ref.kind === 'occurrence' &&
      scope !== 'instance' &&
      times.value !== undefined &&
      (switches ? !keepsDay(times.value, base, timeZone) : times.value.isAllDay)
    ) {
      // A series switches kind on the days it has, and an all-day series
      // only takes a new date one occurrence at a time: saying "done" for a
      // date change the mutation drops would be a lie.
      return yield* invalid(
        switches
          ? 'A repeating event switches between timed and all-day on the days it has: keep the occurrence on its day, or change one occurrence (scope "instance").'
          : 'An all-day repeating event can only be moved one occurrence at a time (scope "instance"); move the whole series in Solunivo.',
      );
    }
    return { attendees, times: times.value, title };
  });

/**
 * What the approval of an update shows: the written event's changed
 * fields, what new guests will read, and who is notified.
 */
const updateSummary = (
  directory: Directory,
  input: ToolInput<'update_event'>,
  {
    base,
    edit,
    reached,
    resolved,
    scope,
    written,
  }: {
    readonly base: ExistingTimes;
    readonly edit: CheckedUpdate;
    readonly reached: ReadonlyArray<string>;
    readonly resolved: ResolvedEvent;
    readonly scope: RecurringScope;
    readonly written: EventRecord;
  },
) => {
  const { granted, ref } = resolved;
  const { calendar } = granted;
  const { attendees, times, title } = edit;
  const onWritten = new Set(
    otherGuests(written, granted.account?.email).map((guest) => guest.email.toLowerCase()),
  );
  const next = attendees?.map((guest) => guest.email.toLowerCase());
  const added = (attendees ?? []).filter((guest) => !onWritten.has(guest.email.toLowerCase()));
  const removed =
    next === undefined ? [] : [...onWritten].filter((email) => !next.includes(email)).sort();
  // Built from the event that is written, not the one that was clicked:
  // for a series-wide change those differ when the occurrence was edited
  // on its own, and the user must see the text new guests will get.
  return summarize(titled('Update', 'event', written.title), [
    calendarLine(calendar.summary, directory.accountLabel(calendar.accountId)),
    ref.kind === 'occurrence' && scopeLine(scope),
    title !== undefined && title !== written.title && changeLine('Title', written.title, title),
    times !== undefined &&
      `When: ${describeWhen(base, directory.timeZone)} → ${describeWhen(times, directory.timeZone)}`,
    times === undefined && `When: ${describeWhen(base, directory.timeZone)}`,
    input.location !== undefined && changeLine('Location', written.location, input.location.trim()),
    input.description !== undefined && changeLine('Notes', written.description, input.description),
    // New guests receive the whole event: show what they will read even
    // where this request does not change it.
    added.length > 0 &&
      input.location === undefined &&
      !!written.location &&
      textLine('Location', written.location),
    added.length > 0 &&
      input.description === undefined &&
      !!written.description &&
      textLine('Notes', written.description),
    added.length > 0 && `Adds ${guestsLine(added.map((guest) => guest.email))}`,
    removed.length > 0 && `Removes ${guestsLine(removed)}`,
    // By address: swapping one guest for another must change the summary.
    reached.length > 0 && peopleLine('Guests who will be notified', reached),
  ]);
};

export const planUpdateEvent = (
  policy: AgentPolicy,
  directory: Directory,
  input: ToolInput<'update_event'>,
) =>
  Effect.gen(function* () {
    const scope = input.scope ?? 'instance';
    const resolved = yield* resolveEvent(directory, input.ref, { scope });
    const { granted, ref } = resolved;
    const { calendar } = granted;
    // A change to one occurrence starts from that occurrence (its own
    // times when it was moved before). A series-wide or "following" change
    // starts from the occurrence's slot in the series: the mutation shifts
    // the series by the distance from that slot, so a moved exception's
    // own times would drag every other occurrence along.
    const base =
      ref.kind === 'occurrence' && scope !== 'instance'
        ? (resolved.slotBase ?? resolved.base)
        : resolved.base;
    const edit = yield* checkUpdate(input, ref, scope, base, directory.timeZone);
    const series = resolved.series;
    if (
      ref.kind === 'occurrence' &&
      scope === 'following' &&
      !isAppleCalendarAccount({ id: ref.accountId }) &&
      series?.recurrence &&
      ref.originalStartUtc > series.startUtc
    ) {
      const source = {
        ...series,
        recurrence: series.recurrence,
        startTimeZone: series.startTimeZone ?? 'UTC',
      };
      const canSplit = yield* Effect.try({
        catch: recurringSplitError,
        try: () => canSplitRecurrence(source, ref.originalStartUtc),
      });
      if (!canSplit) {
        return yield* recurringSplitError();
      }
    }
    // A series-wide switch the mutation would refuse after approval is
    // refused here, before it: listed dates, or on Apple Calendar
    // occurrences changed on their own (those near the slot; the
    // mutation's four-year count stays the backstop).
    const switchesSeries =
      ref.kind === 'occurrence' &&
      scope !== 'instance' &&
      edit.times !== undefined &&
      edit.times.isAllDay !== base.isAllDay;
    if (switchesSeries && series?.recurrence && !switchesKindAsWhole(series.recurrence)) {
      return yield* invalid(
        'This repeating event’s rule names dates or hours of its own, so it switches between timed and all-day one occurrence at a time (scope "instance").',
      );
    }
    if (
      switchesSeries &&
      isAppleCalendarAccount({ id: ref.accountId }) &&
      (resolved.exceptions?.length ?? 0) > 0
    ) {
      return yield* invalid(
        'Some occurrences of this repeating event were changed on their own, so Apple Calendar can’t switch it between timed and all-day as a whole: change one occurrence (scope "instance").',
      );
    }
    const { attendees, times, title } = edit;
    const changes: UpdateEventParams['changes'] = {
      ...(attendees === undefined ? {} : { attendees }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.location === undefined ? {} : { location: input.location.trim() }),
      ...(times === undefined ? {} : timeFields(times)),
      // The kind rides with the times; a timed start's zone too, which an
      // event turning timed keeps.
      ...(times === undefined ? {} : { isAllDay: times.isAllDay }),
      ...(times === undefined || times.isAllDay ? {} : { startTimeZone: times.startTimeZone }),
      ...(title === undefined ? {} : { title }),
    };
    // `written` is what the mutation merges into; `reached` is who gets mail.
    const { guests: reached, written } = reachOf(resolved, scope, granted.account?.email);
    const plan = {
      decision: decideWrite({
        guests: policy.guests,
        level: granted.level,
        providerWritable: isCalendarWritable(calendar),
        touchesGuests: reached.length > 0 || (attendees?.length ?? 0) > 0,
      }),
      run: Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* ref.kind === 'event'
          ? mutations.updateEvent({
              accountId: ref.accountId,
              calendarId: ref.calendarId,
              changes,
              eventId: ref.eventId,
            })
          : mutations.updateRecurring({
              accountId: ref.accountId,
              calendarId: ref.calendarId,
              changes,
              masterId: ref.masterId,
              originalStartUtc: ref.originalStartUtc,
              scope,
            });
        return { status: 'done' as const };
      }),
      summary: updateSummary(directory, input, { base, edit, reached, resolved, scope, written }),
      what: 'Event',
    } satisfies WritePlan<EventMutations>;
    return plan;
  });

export const planDeleteEvent = (
  policy: AgentPolicy,
  directory: Directory,
  input: ToolInput<'delete_event'>,
) =>
  Effect.gen(function* () {
    const scope = input.scope ?? 'instance';
    const resolved = yield* resolveEvent(directory, input.ref, { scope });
    const { base, granted, ref } = resolved;
    const { calendar } = granted;
    const { guests, written } = reachOf(resolved, scope, granted.account?.email);
    const plan = {
      decision: decideWrite({
        guests: policy.guests,
        level: granted.level,
        providerWritable: isCalendarWritable(calendar),
        touchesGuests: guests.length > 0,
      }),
      run: Effect.gen(function* () {
        const mutations = yield* EventMutations;
        yield* ref.kind === 'event'
          ? mutations.deleteEvent({
              accountId: ref.accountId,
              calendarId: ref.calendarId,
              eventId: ref.eventId,
            })
          : mutations.deleteRecurring({
              accountId: ref.accountId,
              calendarId: ref.calendarId,
              masterId: ref.masterId,
              originalStartUtc: ref.originalStartUtc,
              scope,
            });
        return { status: 'done' as const };
      }),
      summary: summarize(titled('Delete', 'event', written.title), [
        calendarLine(calendar.summary, directory.accountLabel(calendar.accountId)),
        `When: ${describeWhen(base, directory.timeZone)}`,
        ref.kind === 'occurrence' && scopeLine(scope),
        guests.length > 0 && peopleLine('Guests who will see it cancelled', guests),
      ]),
      what: 'Event',
    } satisfies WritePlan<EventMutations>;
    return plan;
  });

const RESPONSE_LABEL = { accepted: 'Accept', declined: 'Decline', tentative: 'Maybe' } as const;

export const planRespondToEvent = (
  policy: AgentPolicy,
  directory: Directory,
  input: ToolInput<'respond_to_event'>,
) =>
  Effect.gen(function* () {
    const { base, granted, record, ref } = yield* resolveEvent(directory, input.ref);
    const { calendar } = granted;
    const plan = {
      // An RSVP changes only the user's own answer: the calendar level
      // decides, the guests capability is not involved.
      decision: decideWrite({
        guests: policy.guests,
        level: granted.level,
        providerWritable: true,
        touchesGuests: false,
      }),
      run: Effect.gen(function* () {
        yield* (yield* EventMutations).respondToEvent({
          accountId: ref.accountId,
          calendarId: ref.calendarId,
          // RSVPs are series-wide: an occurrence answers for its master.
          eventId: ref.kind === 'event' ? ref.eventId : ref.masterId,
          response: input.response,
        });
        return { status: 'done' as const };
      }),
      summary: summarize(titled(RESPONSE_LABEL[input.response], 'invitation', record.title), [
        calendarLine(calendar.summary, directory.accountLabel(calendar.accountId)),
        `When: ${describeWhen(base, directory.timeZone)}`,
        record.organizerEmail !== undefined && `Organizer: ${record.organizerEmail}`,
        ref.kind === 'occurrence' && 'Applies to: Every occurrence of the series',
      ]),
      what: 'Event',
    } satisfies WritePlan<EventMutations>;
    return plan;
  });
