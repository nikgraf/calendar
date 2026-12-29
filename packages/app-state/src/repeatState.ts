import {
  type ByDay,
  byDayError,
  type MonthlyOrdinal,
  monthlyOrdinalOf,
  type RecurrenceFrequency,
  type RecurrenceRuleSpec,
  recurrenceLabel,
  repeatUntilError,
  sortWeekdays,
  type TaskRecurrence,
  type Weekday,
  weekdayOf,
} from '@calendar/core';
import { useState } from 'react';

export type RepeatEnds = 'after' | 'never' | 'on';
/** Monthly rules repeat on the anchor's day of the month, or on "the Nth weekday". */
export type MonthlyMode = 'dayOfMonth' | 'weekday';

/** Interval and occurrence count are small positive integers on both backends. */
export const REPEAT_NUMBER_MAX = 999;

/**
 * The interval / count fields are free text; the rule wants a positive
 * integer. Anything else (empty, "3.5", "1e20") reads as 1 rather than
 * reaching a backend — EventKit converts these with trapping casts.
 */
export const parseRepeatNumber = (text: string): number => {
  const value = Number.parseInt(text, 10);
  if (!Number.isFinite(value) || value < 1) {
    return 1;
  }
  return Math.min(REPEAT_NUMBER_MAX, value);
};

/** The validation message for a repeat number the form should refuse, or undefined. */
export const repeatNumberError = (text: string, label: string): string | undefined =>
  /^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= REPEAT_NUMBER_MAX
    ? undefined
    : `${label} must be a whole number between 1 and ${String(REPEAT_NUMBER_MAX)}.`;

/** What a form is seeded from: a task's rule or an event prefill — structurally, so both fit. */
export interface RepeatSeed {
  readonly byDay?: ReadonlyArray<ByDay> | undefined;
  readonly count?: number | undefined;
  readonly freq?: RecurrenceFrequency | undefined;
  readonly interval?: number | undefined;
  readonly untilDate?: string | undefined;
}

/**
 * A rule by its values, whatever order its parts were written in (the
 * form, a stored series and the model's answer list them differently): an
 * interval of one is the default, the weekdays a set. Two rules that
 * repeat alike have the same key; no rule is 'none'.
 */
export const recurrenceKey = (rule: RepeatSeed | undefined): string =>
  rule?.freq === undefined
    ? 'none'
    : JSON.stringify([
        rule.freq,
        rule.interval ?? 1,
        rule.count ?? null,
        rule.untilDate ?? null,
        (rule.byDay ?? []).map((day) => `${String(day.ordinal ?? '')}${day.weekday}`).sort(),
      ]);

/**
 * A rule's key on a day: a weekly rule's one weekday that is the day's
 * own reads as none, since "weekly" from a Monday repeats on Mondays. The
 * model's answer lists no such weekday (`repeatOf`), while a stored rule
 * or the form's may: on that day the two repeat alike.
 */
export const recurrenceKeyOn = (rule: RepeatSeed | undefined, dateIso: string): string => {
  const [only, ...more] = rule?.byDay ?? [];
  return rule?.freq === 'weekly' &&
    more.length === 0 &&
    only?.ordinal === undefined &&
    only?.weekday === weekdayOf(dateIso)
    ? recurrenceKey({ ...rule, byDay: [] })
    : recurrenceKey(rule);
};

/**
 * The repeat form's state, one object so the pure functions below can be
 * tested without React. Weekdays and the monthly ordinal follow the anchor
 * date until the user (or the seed) names them: only then are the stored
 * values authoritative, so moving the date never pins an untouched rule
 * to the weekday it happened to start on.
 */
export interface RepeatFields {
  readonly count: string;
  readonly ends: RepeatEnds;
  readonly interval: string;
  readonly monthly: MonthlyMode;
  /**
   * One of `MONTHLY_ORDINALS` once picked; a seeded rule may hold one the
   * picker does not offer (the 5th, the second to last), kept as it is.
   */
  readonly ordinal: number;
  /** The stored ordinal and weekday count (the seed named them, or the user picked). */
  readonly ordinalExplicit: boolean;
  readonly ordinalWeekday: Weekday;
  readonly repeat: RecurrenceFrequency | 'none';
  readonly until: string;
  /** Mon-first; authoritative only while `weekdaysExplicit`, never empty then. */
  readonly weekdays: ReadonlyArray<Weekday>;
  /**
   * The stored weekdays count: the seed named them (a rule Reminders.app
   * stored explicitly is sent back with them, so an untouched Save never
   * rewrites it) or the user toggled one.
   */
  readonly weekdaysExplicit: boolean;
}

/** The anchor's weekday, or undefined while the date field is mid-edit ('' or partial). */
const anchorWeekday = (anchorIso: string): Weekday | undefined => {
  try {
    return weekdayOf(anchorIso);
  } catch {
    return undefined;
  }
};
const anchorOrdinal = (anchorIso: string): MonthlyOrdinal | undefined => {
  try {
    return monthlyOrdinalOf(anchorIso);
  } catch {
    return undefined;
  }
};

/** The form's opening state for a rule (or none). */
export const seedRepeatFields = (seed: RepeatSeed | undefined): RepeatFields => {
  const byDay = seed?.byDay ?? [];
  const monthlyByDay = seed?.freq === 'monthly' ? byDay[0] : undefined;
  const weeklyByDay = seed?.freq === 'weekly' ? byDay.map((day) => day.weekday) : [];
  return {
    count: String(seed?.count ?? 10),
    ends: seed?.count ? 'after' : seed?.untilDate ? 'on' : 'never',
    interval: String(seed?.interval ?? 1),
    monthly: monthlyByDay?.ordinal === undefined ? 'dayOfMonth' : 'weekday',
    ordinal: monthlyByDay?.ordinal ?? 1,
    ordinalExplicit: monthlyByDay?.ordinal !== undefined,
    ordinalWeekday: monthlyByDay?.weekday ?? 'MO',
    repeat: seed?.freq ?? 'none',
    until: seed?.untilDate ?? '',
    weekdays: sortWeekdays(weeklyByDay),
    weekdaysExplicit: weeklyByDay.length > 0,
  };
};

/** The weekdays the form shows: the stored ones once explicit, else the anchor's. */
export const shownWeekdays = (fields: RepeatFields, anchorIso: string): ReadonlyArray<Weekday> =>
  fields.weekdaysExplicit ? fields.weekdays : [anchorWeekday(anchorIso) ?? 'MO'];

/** The ordinal weekday the form shows: the stored one once explicit, else the anchor's. */
export const shownOrdinal = (
  fields: RepeatFields,
  anchorIso: string,
): { readonly ordinal: number; readonly weekday: Weekday } =>
  fields.ordinalExplicit
    ? { ordinal: fields.ordinal, weekday: fields.ordinalWeekday }
    : { ordinal: anchorOrdinal(anchorIso) ?? 1, weekday: anchorWeekday(anchorIso) ?? 'MO' };

/** Toggles a weekday, keeping Monday-first order; the last selected day cannot be removed. */
export const toggleWeekdayIn = (
  days: ReadonlyArray<Weekday>,
  day: Weekday,
): ReadonlyArray<Weekday> => {
  if (!days.includes(day)) {
    return sortWeekdays([...days, day]);
  }
  return days.length === 1 ? days : days.filter((existing) => existing !== day);
};

/**
 * The rule the form describes, as both backends accept it, or undefined
 * when repeat is off. The wire stays minimal: a weekly rule names its
 * weekdays only once they are explicit (RFC 5545 and EventKit default to
 * the start's weekday otherwise); a monthly rule names a weekday only in
 * "weekday" mode.
 */
export const repeatSpecFrom = (
  fields: RepeatFields,
  anchorIso: string,
): TaskRecurrence | undefined => {
  if (fields.repeat === 'none') {
    return undefined;
  }
  const byDay: Array<ByDay> =
    fields.repeat === 'weekly' && fields.weekdaysExplicit
      ? fields.weekdays.map((weekday) => ({ weekday }))
      : fields.repeat === 'monthly' && fields.monthly === 'weekday'
        ? [shownOrdinal(fields, anchorIso)]
        : [];
  return {
    ...(byDay.length > 0 ? { byDay } : {}),
    ...(fields.ends === 'after' ? { count: parseRepeatNumber(fields.count) } : {}),
    freq: fields.repeat,
    interval: parseRepeatNumber(fields.interval),
    ...(fields.ends === 'on' && fields.until ? { untilDate: fields.until } : {}),
  };
};

/**
 * Why a repeat that ends "on date" is refused, or undefined: its day was
 * emptied. The rule the fields make has no end then, and would be saved
 * as one that repeats for good.
 */
export const repeatEndError = (fields: RepeatFields): string | undefined =>
  fields.repeat !== 'none' && fields.ends === 'on' && fields.until === ''
    ? 'Choose the day the repeat ends.'
    : undefined;

/** Save's checks of a reminder's repeat fields, numbers as typed, from its first day. */
export const repeatFieldsError = (fields: RepeatFields, anchorIso: string): string | undefined => {
  const spec = repeatSpecFrom(fields, anchorIso);
  return spec === undefined
    ? undefined
    : (repeatNumberError(fields.interval, 'The repeat interval') ??
        (fields.ends === 'after'
          ? repeatNumberError(fields.count, 'The occurrence count')
          : undefined) ??
        byDayError(spec) ??
        repeatEndError(fields) ??
        repeatUntilError(spec, anchorIso));
};

/**
 * A form's rule for another day than the form's: "monthly on the last
 * Friday" that named the form's own day names the new one's. Any other
 * weekday was picked, and stays. The rule does not tell one picked by hand
 * that happens to be the form's own day: that one moves too.
 */
export const ruleOnDay = <Rule extends RepeatSeed>(
  rule: Rule,
  { from, to }: { readonly from: string; readonly to: string },
): Rule => {
  const [only, ...more] = rule.byDay ?? [];
  const untouched = seedRepeatFields(undefined);
  const own = shownOrdinal(untouched, from);
  return rule.freq === 'monthly' &&
    more.length === 0 &&
    only?.ordinal === own.ordinal &&
    only.weekday === own.weekday
    ? { ...rule, byDay: [shownOrdinal(untouched, to)] }
    : rule;
};

/**
 * The fields for `rule`: `typed` where they make that rule from `anchorIso`
 * (an invalid number kept as typed, weekdays that follow the date), else
 * the rule's own. A to-do's rule lives in its item, which a turn changes;
 * the fields a thread kept with it are what the form had typed for it.
 */
export const repeatFieldsFor = (
  rule: RepeatSeed | undefined,
  typed: RepeatFields | undefined,
  anchorIso: string,
): RepeatFields =>
  typed !== undefined && recurrenceKey(repeatSpecFrom(typed, anchorIso)) === recurrenceKey(rule)
    ? typed
    : seedRepeatFields(rule);

/** The rule as displayed: the wire spec, with a weekly rule's weekdays always shown. */
export const repeatDisplaySpec = (
  fields: RepeatFields,
  anchorIso: string,
): RecurrenceRuleSpec | undefined => {
  const spec = repeatSpecFrom(fields, anchorIso);
  return spec?.freq !== 'weekly'
    ? spec
    : { ...spec, byDay: shownWeekdays(fields, anchorIso).map((weekday) => ({ weekday })) };
};

/**
 * Whether the fields make another rule than the ones the form was seeded
 * with — by value (`recurrenceKey`), so a rule changed and changed back,
 * or one that left for a thread and came back, is the same rule. Both are
 * read on the same day: an untouched weekly rule follows the date.
 */
export const repeatChangedSince = (
  seeded: RepeatFields,
  fields: RepeatFields,
  anchorIso: string,
): boolean =>
  recurrenceKey(repeatSpecFrom(fields, anchorIso)) !==
  recurrenceKey(repeatSpecFrom(seeded, anchorIso));

/** A form's repeat, kept with what "changed" is measured against. */
export interface RepeatState {
  readonly fields: RepeatFields;
  /**
   * The fields as seeded, kept: not the seed read again, which a form may
   * derive from what it holds now (an event's lines are read with its
   * start time, and a UTC end falls on another day once that moves).
   */
  readonly seeded: RepeatFields;
  /** Names the seed: another one (a series' master arrived after the form opened) seeds the form again. */
  readonly seedKey: string | undefined;
}

export const seedRepeat = (seed: RepeatSeed | undefined, seedKey?: string): RepeatState => {
  const fields = seedRepeatFields(seed);
  return { fields, seeded: fields, seedKey };
};

/** What happens to a form's repeat fields. */
export type RepeatEdit =
  /** Fields a thread kept (`repeatFields`) come back as they were, an invalid number included. */
  | { readonly fields: RepeatFields; readonly kind: 'kept' }
  | { readonly kind: 'ordinal'; readonly ordinal: MonthlyOrdinal }
  | { readonly kind: 'ordinal-weekday'; readonly weekday: Weekday }
  /** Another rule in place of the fields (a conversion carries the other editor's in). */
  | { readonly kind: 'rule'; readonly rule: RepeatSeed | undefined }
  /**
   * A phrase's rule, from its day: the fields as they stand where they
   * make it already (`repeatFieldsFor`), so a phrase that keeps the rule
   * keeps what was typed for it.
   */
  | { readonly anchorIso: string; readonly kind: 'said'; readonly rule: RepeatSeed | undefined }
  | {
      readonly kind: 'set';
      readonly to: Partial<
        Pick<RepeatFields, 'count' | 'ends' | 'interval' | 'monthly' | 'repeat' | 'until'>
      >;
    }
  | { readonly kind: 'weekday'; readonly weekday: Weekday };

/**
 * The repeat fields after `edit`. `anchorIso` is the form's due or start
 * date: a weekday toggled starts from its weekday, and picking an ordinal
 * or a weekday of the month makes both authoritative, so the pair stops
 * following the date from then on.
 */
export const editRepeat = (
  fields: RepeatFields,
  edit: RepeatEdit,
  anchorIso: string,
): RepeatFields => {
  switch (edit.kind) {
    case 'kept':
      return edit.fields;
    case 'ordinal':
      return {
        ...fields,
        ordinal: edit.ordinal,
        ordinalExplicit: true,
        ordinalWeekday: shownOrdinal(fields, anchorIso).weekday,
      };
    case 'ordinal-weekday':
      return {
        ...fields,
        ordinal: shownOrdinal(fields, anchorIso).ordinal,
        ordinalExplicit: true,
        ordinalWeekday: edit.weekday,
      };
    case 'rule':
      return seedRepeatFields(edit.rule);
    case 'said':
      return repeatFieldsFor(edit.rule, fields, edit.anchorIso);
    case 'set':
      return { ...fields, ...edit.to };
    case 'weekday':
      return {
        ...fields,
        weekdays: toggleWeekdayIn(shownWeekdays(fields, anchorIso), edit.weekday),
        weekdaysExplicit: true,
      };
  }
};

/**
 * What the repeat controls show and call, the same for the event editor
 * (RRULE for Google, the structured rule for Apple Calendar) and the
 * Reminders form (EKRecurrenceRule). `edit` takes each change to the form
 * that holds `fields`.
 */
export const repeatControls = (
  { fields, seeded }: RepeatState,
  anchorIso: string,
  edit: (edit: RepeatEdit) => void,
) => {
  const ordinal = shownOrdinal(fields, anchorIso);
  const shown = repeatDisplaySpec(fields, anchorIso);
  return {
    repeat: fields.repeat,
    /** The rule is another one than the form was seeded with (`repeatChangedSince`). */
    repeatChanged: repeatChangedSince(seeded, fields, anchorIso),
    repeatCount: fields.count,
    repeatEnds: fields.ends,
    /** The fields as they stand, numbers as typed: what a thread keeps per draft. */
    repeatFields: fields,
    repeatInterval: fields.interval,
    repeatMonthly: fields.monthly,
    repeatOrdinal: ordinal.ordinal,
    repeatOrdinalWeekday: ordinal.weekday,
    /** "Weekly on weekends", for the summary line under the controls; '' when off. */
    repeatSummary: shown === undefined ? '' : recurrenceLabel(shown),
    repeatUntil: fields.until,
    repeatWeekdays: shownWeekdays(fields, anchorIso),
    resetRepeat: (rule: RepeatSeed | undefined) => edit({ kind: 'rule', rule }),
    restoreRepeatFields: (kept: RepeatFields) => edit({ fields: kept, kind: 'kept' }),
    setRepeat: (repeat: RecurrenceFrequency | 'none') => edit({ kind: 'set', to: { repeat } }),
    setRepeatCount: (count: string) => edit({ kind: 'set', to: { count } }),
    setRepeatEnds: (ends: RepeatEnds) => edit({ kind: 'set', to: { ends } }),
    setRepeatInterval: (interval: string) => edit({ kind: 'set', to: { interval } }),
    setRepeatMonthly: (monthly: MonthlyMode) => edit({ kind: 'set', to: { monthly } }),
    setRepeatOrdinal: (next: MonthlyOrdinal) => edit({ kind: 'ordinal', ordinal: next }),
    setRepeatOrdinalWeekday: (weekday: Weekday) => edit({ kind: 'ordinal-weekday', weekday }),
    setRepeatUntil: (until: string) => edit({ kind: 'set', to: { until } }),
    toggleWeekday: (weekday: Weekday) => edit({ kind: 'weekday', weekday }),
  };
};

/** The repeat part of an editor's model, as the repeat controls take it. */
export type RepeatControls = ReturnType<typeof repeatControls>;

/** The to-do form's repeat, until its fields are one value like the event form's. */
export const useRepeatState = (seed: RepeatSeed | undefined, anchorIso: string) => {
  const [state, setState] = useState<RepeatState>(() => seedRepeat(seed));
  const edit = (next: RepeatEdit) =>
    setState((current) => ({ ...current, fields: editRepeat(current.fields, next, anchorIso) }));
  return {
    ...repeatControls(state, anchorIso, edit),
    takeRule: (rule: RepeatSeed | undefined, from: string) =>
      edit({ anchorIso: from, kind: 'said', rule }),
    toSpec: () => repeatSpecFrom(state.fields, anchorIso),
  };
};
