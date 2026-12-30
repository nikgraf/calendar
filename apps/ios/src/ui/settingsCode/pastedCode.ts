import { extractSettingsCode } from '@calendar/core/settingsCode';

/** Where each code in the text starts. */
const startsIn = (text: string): ReadonlyArray<number> =>
  [...text.matchAll(/MAYTIDE:\d+:/gi)].map((match) => match.index);

/** How many characters two texts share from the front, or from the back. */
const shared = (a: string, b: string, back: boolean): number => {
  const end = Math.min(a.length, b.length);
  let count = 0;
  while (count < end && a.at(back ? -1 - count : count) === b.at(back ? -1 - count : count)) {
    count++;
  }
  return count;
};

/**
 * What a change of the paste field means: the code that landed, if one
 * did, and the text the field holds from then on. iOS pastes at the
 * cursor, so a second code lands against the one still in the field, and
 * the two read as the first. The code just put in is the one meant, the
 * same one again included, and it takes the field over. Typing and
 * deleting land nothing while the field holds a code.
 */
export const pastedCode = (
  before: string,
  value: string,
): { readonly code: string | null; readonly text: string } => {
  const head = shared(before, value, false);
  const tail = shared(before, value, true);
  const changed =
    value.length - head - Math.min(tail, Math.min(before.length, value.length) - head);
  const held = extractSettingsCode(before);
  if (changed <= 1 && held !== null) {
    return { code: null, text: value };
  }
  // The last code to start ahead of what the field held behind the cursor, up
  // to the next one. Old letters may stay behind it: decoding ignores them.
  const starts = startsIn(value);
  const last = starts.findLastIndex((start) => start < value.length - tail);
  const code =
    extractSettingsCode(value.slice(starts[last], starts[last + 1])) ?? extractSettingsCode(value);
  const landed = code !== held || starts.length > startsIn(before).length;
  return code !== null && landed ? { code, text: code } : { code: null, text: value };
};
