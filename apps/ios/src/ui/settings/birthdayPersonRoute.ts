import type { BirthdayRecord } from '@calendar/core';

/** A person with a birthday, as their page needs them named. */
export type BirthdayPersonRef = Pick<BirthdayRecord, 'day' | 'displayName' | 'month' | 'year'>;

/** The person as the strings their page's route carries. */
export const birthdayPersonParams = (
  person: BirthdayPersonRef,
): { day: string; month: string; name: string; year?: string } => ({
  day: String(person.day),
  month: String(person.month),
  name: person.displayName,
  ...(person.year === undefined ? {} : { year: String(person.year) }),
});

/** A route string as the number it spells, or null when it spells none. */
const numberOf = (text: string | undefined): number | null => {
  if (text === undefined || text.trim() === '') {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/**
 * The route's strings as a person, or null when they name none (no name,
 * a day that is no number). Any number is a day or a month here: a stored
 * exception may hold a date no calendar has, and this page is where it is
 * handed back to the defaults.
 */
export const birthdayPersonOfParams = (params: {
  readonly day?: string;
  readonly month?: string;
  readonly name?: string;
  readonly year?: string;
}): BirthdayPersonRef | null => {
  const day = numberOf(params.day);
  const month = numberOf(params.month);
  const year = params.year === undefined ? undefined : Number(params.year);
  if (
    !params.name ||
    day === null ||
    month === null ||
    (year !== undefined && !Number.isInteger(year))
  ) {
    return null;
  }
  return { day, displayName: params.name, month, ...(year === undefined ? {} : { year }) };
};
