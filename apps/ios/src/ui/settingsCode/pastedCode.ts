import { decodeSettingsCode, extractSettingsCode } from '@calendar/core/settingsCode';
import { Effect, Option } from 'effect';

interface FoundCode {
  readonly code: string;
  /** What it decodes to; null when it is damaged. */
  readonly settings: string | null;
}

/** Where each code in the text starts, however little of it is there. */
const startsIn = (text: string): ReadonlyArray<number> =>
  [...text.matchAll(/MAYTIDE:\d+:/gi)].map((match) => match.index);

/** Every code in the text: each runs up to where the next one starts. */
const codesIn = (text: string): ReadonlyArray<FoundCode> => {
  const starts = startsIn(text);
  return starts.flatMap((start, index) => {
    const code = extractSettingsCode(text.slice(start, starts[index + 1]));
    if (code === null) {
      return [];
    }
    const settings = Option.getOrNull(Effect.runSync(Effect.option(decodeSettingsCode(code))));
    return [{ code, settings: settings && JSON.stringify(settings) }];
  });
};

/** How many characters went in between two texts, whatever they replaced. */
const putIn = (before: string, value: string): number => {
  const most = Math.min(before.length, value.length);
  let head = 0;
  while (head < most && before[head] === value[head]) {
    head++;
  }
  let tail = 0;
  while (tail < most - head && before.at(-1 - tail) === value.at(-1 - tail)) {
    tail++;
  }
  return value.length - head - tail;
};

/**
 * What a change of the paste field means: the code that landed, if one
 * did, and the text the field holds from then on. iOS pastes at the
 * cursor, so a second code lands against the one still in the field, and
 * the two read as the first. So each code in the text is looked at on its
 * own: one with other settings than the field held is the one meant, then
 * a damaged one that is no leftover of the old, then the same one put in
 * once more. It takes the field over. Typing, deleting and other words
 * beside a code land nothing.
 */
export const pastedCode = (
  before: string,
  value: string,
): { readonly code: string | null; readonly text: string } => {
  const held = codesIn(before);
  const now = codesIn(value);
  const pasted = putIn(before, value) > 1;
  const landed =
    now.findLast(
      ({ settings }) => settings !== null && !held.some((old) => old.settings === settings),
    ) ??
    now.findLast(({ code, settings }) => settings === null && pasted && !before.includes(code)) ??
    (startsIn(value).length > startsIn(before).length
      ? (now.findLast(({ settings }) => settings !== null) ?? (pasted ? now.at(-1) : undefined))
      : undefined);
  return landed ? { code: landed.code, text: landed.code } : { code: null, text: value };
};
