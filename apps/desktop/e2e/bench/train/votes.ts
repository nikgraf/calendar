/**
 * One answer out of several a teacher gave to the same turn. A teacher
 * asked once is wrong now and then in a way it is not when asked again
 * (an hour said without its part of the day comes back in the morning
 * in one run of five): asked a few times, the answer most of the others
 * agree with is the label. Nothing here reads the phrase or knows what a
 * part means: the parts are compared as they were written.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A value as text, an object's keys in one order: the same value reads the same. */
const stable = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stable).join(',')}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
};

/**
 * The answer the others agree with most, part by part (a part two
 * answers both leave out counts as agreed), the earliest of equals; and
 * how many of the answers are that answer whole. Undefined for no
 * answers.
 */
export const agreedAnswer = (
  answers: ReadonlyArray<unknown>,
): { readonly agreed: number; readonly index: number } | undefined => {
  const records = answers.map((answer) => (isRecord(answer) ? answer : {}));
  const keys = [...new Set(records.flatMap((record) => Object.keys(record)))];
  const whole = answers.map(stable);
  const parts = records.map((record) => keys.map((key) => stable(record[key])));
  let best: { readonly index: number; readonly score: number } | undefined;
  for (const [index, mine] of parts.entries()) {
    const score = parts.reduce(
      (sum, theirs, other) =>
        other === index ? sum : sum + mine.filter((part, at) => part === theirs[at]).length,
      0,
    );
    if (best === undefined || score > best.score) {
      best = { index, score };
    }
  }
  if (best === undefined) {
    return undefined;
  }
  const chosen = whole[best.index];
  return { agreed: whole.filter((text) => text === chosen).length, index: best.index };
};
