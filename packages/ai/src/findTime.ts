import { Temporal, type FindSlotsConstraints } from '@calendar/core';
import { meaningfulText, realDate, realTime } from './shared.ts';

/** What the model is asked to extract from one constraint sentence. */
export interface FindTimeParse {
  /** ISO weekday numbers, 1 = Monday … 7 = Sunday. */
  readonly daysOfWeek?: ReadonlyArray<number>;
  readonly durationMinutes?: number;
  /** `HH:MM`, 24-hour daily bounds ("mornings" → 08:00–12:00). */
  readonly earliestTime?: string;
  readonly latestTime?: string;
  /** What the eventual event is for ("focus", "call with Anna"). */
  readonly title?: string;
  /** `YYYY-MM-DD` inclusive date window. */
  readonly windowEndDate?: string;
  readonly windowStartDate?: string;
}

const MAX_DURATION_MINUTES = 12 * 60;
const DEFAULT_WINDOW_DAYS = 7;

export type FindTimeResult =
  | {
      readonly constraints: FindSlotsConstraints;
      readonly kind: 'parsed';
      readonly title?: string;
    }
  | { readonly kind: 'rejected'; readonly reason: string };

/**
 * Validates a model's answer and fills what it leaves out: the length the
 * finder shows where the words say none, the coming week for a window.
 * No word rule holds the answer to the sentence: the model reads it.
 */
export const normalizeFindTime = (
  parse: FindTimeParse,
  {
    fallbackDurationMinutes,
    referenceDate,
  }: {
    /** Searched for when the phrase does not say how long. */
    fallbackDurationMinutes?: number | undefined;
    referenceDate: string;
  },
): FindTimeResult => {
  // The model's length where the words gave one, else the form's.
  const duration = parse.durationMinutes ?? fallbackDurationMinutes;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    return { kind: 'rejected', reason: 'Say how long you need — e.g. "90 min".' };
  }
  if (duration > MAX_DURATION_MINUTES) {
    return { kind: 'rejected', reason: 'Durations above 12 hours are not supported.' };
  }
  const start = realDate(parse.windowStartDate) ?? referenceDate;
  const fallbackEnd = Temporal.PlainDate.from(start)
    .add({ days: DEFAULT_WINDOW_DAYS - 1 })
    .toString();
  let end = realDate(parse.windowEndDate) ?? fallbackEnd;
  if (Temporal.PlainDate.compare(end, start) < 0) {
    end = fallbackEnd;
  }
  const earliestTime = realTime(parse.earliestTime);
  const latestTime = realTime(parse.latestTime);
  if (earliestTime && latestTime && latestTime <= earliestTime) {
    return { kind: 'rejected', reason: "That time window couldn't be read — try rephrasing." };
  }
  const daysOfWeek = parse.daysOfWeek?.filter(
    (dayNumber) => Number.isInteger(dayNumber) && dayNumber >= 1 && dayNumber <= 7,
  );
  const title = meaningfulText(parse.title);
  return {
    constraints: {
      ...(daysOfWeek && daysOfWeek.length > 0 ? { daysOfWeek } : {}),
      durationMinutes: Math.round(duration),
      ...(earliestTime ? { earliestTime } : {}),
      ...(latestTime ? { latestTime } : {}),
      windowEndDate: end,
      windowStartDate: start,
    },
    kind: 'parsed',
    ...(title ? { title } : {}),
  };
};
