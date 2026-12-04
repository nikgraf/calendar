import {
  buildEventTimes,
  buildRecurrenceRule,
  byDayError,
  type EventDraft,
  EventReminders,
  expandRecurringEvent,
  type FreeSlot,
  GeoLocation,
  geoMatches,
  repeatUntilError,
  type TaskProvider,
  Temporal,
  timedTaskSlot,
  validateEventDraft,
} from '@calendar/core';
import type { QuickAddTaskPrefill } from '@calendar/ai';
import { type Draft, type DraftExtras, isAtSlot } from './draftThread.ts';
import type { EventEditorPrefill } from './editorModel.ts';
import { repeatSpecFrom, seedRepeatFields } from './repeatState.ts';

/**
 * What the calendar draws for the thread's drafts: each event draft as a
 * block in its calendar's color, every occurrence of a repeating one in
 * the visible range, each dated to-do draft in a to-do's own shape, the
 * focused one marked, and the free slots a finder phrase offered beside
 * the focused draft as fainter candidates, and where the focused draft
 * stood before the step on show moved it. Nothing here is stored — the
 * previews are derived from the drafts (and the live form for the focused
 * one) on every change.
 */

interface PreviewFields {
  /**
   * The hex of the calendar or Reminders list the draft would be created
   * in; none for a to-do on a list without a color (Google's), which is
   * drawn in the neutral look its stored to-dos have.
   */
  readonly color?: string | undefined;
  readonly date: string;
  /**
   * A timed to-do's own time. Its row may start earlier: a reminder late
   * in the day takes the day's last half hour.
   */
  readonly dueTime?: string | undefined;
  /** The day it ends on, when not `date` (a multi-day or overnight draft). */
  readonly endDate?: string | undefined;
  readonly endTime: string;
  readonly focused: boolean;
  readonly id: string;
  readonly isAllDay: boolean;
  /**
   * What the draft would be written as: an event, or a to-do — drawn as
   * one, on its day, or at its time where its list keeps one.
   */
  readonly item: 'event' | 'todo';
  /** The RRULE line the save would write, when the draft repeats. */
  readonly recurrence?: ReadonlyArray<string> | undefined;
  readonly startTime: string;
  readonly title: string;
}

/**
 * What the calendar draws for a thread, by `kind`: a `draft`; a
 * `candidate`, a free slot offered beside the focused draft (a click
 * moves the draft into `slot`); or `was`, where the focused draft stood
 * before the step on show moved it — an outline, nothing to click.
 */
export type DraftPreview =
  | PlacedPreview
  | (PreviewFields & { readonly kind: 'candidate'; readonly slot: FreeSlot });

/** A draft where it stands, or where it stood. */
type PlacedPreview = PreviewFields & { readonly kind: 'draft' | 'was' };

interface OccurrenceFields {
  readonly color?: string | undefined;
  readonly draftId: string;
  /** A timed to-do's own time, which its label says (`dueTime`). */
  readonly dueUtc?: number | undefined;
  readonly endDate?: string | undefined;
  readonly endTime: string;
  readonly endUtc: number;
  readonly focused: boolean;
  readonly isAllDay: boolean;
  readonly item: 'event' | 'todo';
  /** Unique within the strip: the draft's id, and the occurrence's start for a repeat. */
  readonly key: string;
  readonly startDate?: string | undefined;
  readonly startTime: string;
  readonly startUtc: number;
  readonly title: string;
}

/**
 * One block to draw, by `kind` as its preview's: a draft or one
 * occurrence of a repeating draft, a free slot offered beside one (a
 * click moves the draft, `draftId`, into `slot`), or where the draft was.
 */
export type DraftOccurrence =
  | (OccurrenceFields & { readonly kind: 'draft' | 'was' })
  | (OccurrenceFields & { readonly kind: 'candidate'; readonly slot: FreeSlot });

/** The RRULE a prefill's repeat fields build, the way Save builds it. */
export const prefillRecurrence = (
  prefill: EventEditorPrefill,
  timeZone: string,
): ReadonlyArray<string> | undefined => {
  const spec = repeatSpecFrom(seedRepeatFields(prefill.recurrence), prefill.date);
  return spec ? [buildRecurrenceRule(spec, prefill.isAllDay, timeZone)] : undefined;
};

/** An event draft's preview, in its calendar's color. */
export const previewOfPrefill = (
  id: string,
  prefill: EventEditorPrefill,
  { color, focused, timeZone }: { color: string; focused: boolean; timeZone: string },
): PlacedPreview => ({
  color,
  date: prefill.date,
  ...(prefill.endDate === undefined ? {} : { endDate: prefill.endDate }),
  endTime: prefill.endTime,
  focused,
  id,
  isAllDay: prefill.isAllDay,
  item: 'event',
  kind: 'draft',
  recurrence: prefillRecurrence(prefill, timeZone),
  startTime: prefill.startTime,
  title: prefill.title,
});

/** A clock time of a minute of the day, `HH:MM`; the day's end is its last minute, as a time field has no 24:00. */
const clockTime = (minute: number): string => {
  const within = Math.min(minute, 24 * 60 - 1);
  return `${String(Math.floor(within / 60)).padStart(2, '0')}:${String(within % 60).padStart(2, '0')}`;
};

/**
 * A to-do draft's preview, as its stored to-do would be drawn: on its day,
 * or — where its list keeps a time (a Reminders list) and it has one — in
 * the half hour a stored reminder takes at its time. None while it has no
 * due day: there is nowhere on the calendar to draw it.
 */
export const todoPreview = (
  id: string,
  prefill: QuickAddTaskPrefill,
  {
    color,
    focused,
    keepsTime,
    undated,
  }: { color: string | undefined; focused: boolean; keepsTime: boolean; undated: boolean },
): PlacedPreview | undefined => {
  if (undated) {
    return undefined;
  }
  const slot =
    keepsTime && prefill.time !== undefined
      ? timedTaskSlot({ dueDate: prefill.date, dueTime: prefill.time })
      : undefined;
  return {
    ...(color === undefined ? {} : { color }),
    date: prefill.date,
    ...(slot ? { dueTime: prefill.time } : {}),
    endTime: slot ? clockTime(slot.endMinute) : '00:00',
    focused,
    id,
    isAllDay: slot === undefined,
    item: 'todo',
    kind: 'draft',
    startTime: slot ? clockTime(slot.startMinute) : '00:00',
    title: prefill.title,
  };
};

/** A preview drawn once, without the rule it repeats by. */
export const drawnOnce = (preview: PlacedPreview): PlacedPreview => {
  const { recurrence: _rule, ...once } = preview;
  return once;
};

/**
 * Where a draft stood before a step moved it, for the calendar to outline:
 * its preview then, once — a repeat is not outlined at every occurrence.
 */
export const wasPreview = (before: PlacedPreview): DraftPreview => ({
  ...drawnOnce(before),
  focused: false,
  kind: 'was',
});

/**
 * Whether the calendar would draw two previews in the same place: the same
 * days, and hours — a timed to-do's own time too, as two late ones share a row.
 */
export const samePlace = (one: DraftPreview | undefined, other: DraftPreview | undefined) =>
  one === undefined || other === undefined
    ? one === other
    : one.date === other.date &&
      (one.endDate ?? one.date) === (other.endDate ?? other.date) &&
      one.isAllDay === other.isAllDay &&
      one.dueTime === other.dueTime &&
      (one.isAllDay || (one.startTime === other.startTime && one.endTime === other.endTime));

/**
 * The free slots offered beside the focused draft, as blocks: every slot
 * of the draft's proposals but the one it sits in (as the form has it),
 * each a click away from becoming the draft's own times. Not drawn for
 * a draft out of focus — its slots wait until it is.
 */
export const candidatePreviews = (
  draft: Draft,
  current: EventEditorPrefill,
  { color }: { color: string },
): ReadonlyArray<DraftPreview> =>
  (draft.slots ?? [])
    .filter((slot) => !isAtSlot({ kind: 'event', prefill: current }, slot))
    .map((slot) => ({
      color,
      date: slot.date,
      endTime: slot.endTime,
      focused: false,
      id: draft.id,
      isAllDay: false,
      item: 'event',
      kind: 'candidate',
      slot,
      startTime: slot.startTime,
      title: current.title,
    }));

/**
 * The blocks to draw for a range: a draft once, a repeating draft at every
 * occurrence the range holds (through the same expander the grid uses for
 * stored series), a candidate and a trace once.
 */
export const draftOccurrences = (
  previews: ReadonlyArray<DraftPreview>,
  rangeStartUtc: number,
  rangeEndUtc: number,
  timeZone: string,
): ReadonlyArray<DraftOccurrence> =>
  previews.flatMap((preview): ReadonlyArray<DraftOccurrence> => {
    // The focused draft is the live form: a date or time field mid-edit
    // ('' or partial) builds no times. Such a draft is simply not drawn
    // until the field is whole again — never a crash in the grid.
    let times;
    let dueUtc;
    try {
      times = buildEventTimes(preview, timeZone);
      dueUtc =
        preview.dueTime === undefined
          ? undefined
          : Temporal.PlainDate.from(preview.date).toZonedDateTime({
              plainTime: Temporal.PlainTime.from(preview.dueTime),
              timeZone,
            }).epochMilliseconds;
    } catch {
      return [];
    }
    const shared = {
      ...(preview.kind === 'candidate'
        ? { kind: preview.kind, slot: preview.slot }
        : { kind: preview.kind }),
      ...(preview.color === undefined ? {} : { color: preview.color }),
      draftId: preview.id,
      ...(dueUtc === undefined ? {} : { dueUtc }),
      endTime: preview.endTime,
      focused: preview.focused,
      isAllDay: preview.isAllDay,
      item: preview.item,
      startTime: preview.startTime,
      title: preview.title,
    };
    if (preview.recurrence === undefined) {
      return times.startUtc < rangeEndUtc && times.endUtc > rangeStartUtc
        ? [
            {
              ...shared,
              ...('endDate' in times ? { endDate: times.endDate, startDate: times.startDate } : {}),
              endUtc: times.endUtc,
              // A candidate's key names its slot: a draft can have several
              // beside it. A trace's says what it is: its draft is drawn too.
              key:
                preview.kind === 'candidate'
                  ? `${preview.id}:slot:${preview.date}T${preview.startTime}`
                  : preview.kind === 'was'
                    ? `${preview.id}:was`
                    : preview.id,
              startUtc: times.startUtc,
            },
          ]
        : [];
    }
    return expandRecurringEvent(
      {
        ...('endDate' in times ? { endDate: times.endDate, startDate: times.startDate } : {}),
        endUtc: times.endUtc,
        id: preview.id,
        isAllDay: preview.isAllDay,
        recurrence: preview.recurrence,
        startTimeZone: timeZone,
        startUtc: times.startUtc,
      },
      rangeStartUtc,
      rangeEndUtc,
    ).map((instance) => ({
      ...shared,
      ...(instance.startDate !== undefined
        ? { endDate: instance.endDate, startDate: instance.startDate }
        : {}),
      endUtc: instance.endUtc,
      key: `${preview.id}:${String(instance.startUtc)}`,
      startUtc: instance.startUtc,
    }));
  });

/**
 * Why a draft cannot be written as it stands, in the editor's own words,
 * or undefined: the checks Save runs on the form, for a draft that is
 * not in the form ("Add all").
 */
export const prefillError = (
  prefill: EventEditorPrefill,
  { calendarKey, timeZone }: { calendarKey: string; timeZone: string },
): string | undefined => {
  const invalid = validateEventDraft({ ...prefill, calendarKey }, timeZone);
  if (invalid) {
    return invalid;
  }
  const spec = repeatSpecFrom(seedRepeatFields(prefill.recurrence), prefill.date);
  return spec ? (byDayError(spec) ?? repeatUntilError(spec, prefill.date)) : undefined;
};

/**
 * A draft as the create would write it, for the drafts that are not in
 * the form ("Add all"): the fields a prefill holds and what the form held
 * beyond them while it showed the draft, in the calendar it goes to
 * (guests only where it can invite), the calendar's default
 * notifications unless they were edited — an Apple calendar has no
 * default, so it gets the list as edited, or none, as Save sends it.
 */
export const eventDraftFromPrefill = (
  prefill: EventEditorPrefill,
  {
    accountId,
    calendarId,
    canInvite = false,
    extras,
    provider = 'google',
    timeZone,
  }: {
    accountId: string;
    calendarId: string;
    canInvite?: boolean | undefined;
    extras?: DraftExtras | undefined;
    /** The calendar's: what its notifications can be. */
    provider?: TaskProvider | undefined;
    timeZone: string;
  },
): EventDraft => {
  const recurrence = prefillRecurrence(prefill, timeZone);
  const description = extras?.description.trim();
  const location = prefill.location?.trim();
  // Only coordinates picked for this very text reach the write, as Save does it.
  const geo =
    extras?.geo && location && geoMatches(extras.geo, location)
      ? new GeoLocation({ ...extras.geo, source: location })
      : undefined;
  const reminders =
    provider === 'apple' && !(extras?.reminders && !extras.reminders.useDefault)
      ? new EventReminders({ overrides: [], useDefault: false })
      : extras?.reminders;
  return {
    accountId,
    ...(canInvite && extras && extras.attendees.length > 0 ? { attendees: extras.attendees } : {}),
    calendarId,
    ...(description ? { description } : {}),
    ...(geo ? { geo } : {}),
    isAllDay: prefill.isAllDay,
    ...(prefill.location ? { location: prefill.location } : {}),
    ...(recurrence ? { recurrence } : {}),
    ...(reminders ? { reminders } : {}),
    title: prefill.title.trim(),
    ...buildEventTimes(prefill, timeZone),
  };
};
