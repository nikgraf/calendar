import { extractSettingsCode } from '@calendar/core/settingsCode';

const CODE_START = /MAYTIDE:\d+:/gi;

/**
 * What a change of the paste field means: the code that landed, if one
 * did, and the text the field holds from then on. iOS pastes at the
 * cursor, so a second code lands against the one still in the field, and
 * the two read as the first. What was put in counts on its own: a code in
 * it takes the field over, the same code again included. Typing around a
 * code lands nothing.
 */
export const pastedCode = (
  before: string,
  value: string,
): { readonly code: string | null; readonly text: string } => {
  const added = value.length - before.length;
  let head = 0;
  while (head < before.length && before[head] === value[head]) {
    head++;
  }
  let tail = 0;
  while (tail < before.length && before.at(-1 - tail) === value.at(-1 - tail)) {
    tail++;
  }
  // Put in, not replaced: anywhere from `first` to `head` when the two texts
  // repeat each other (every code starts alike). A code's own start decides.
  const first = before.length - tail;
  if (before !== '' && added > 0 && first <= head) {
    const starts = [...value.matchAll(CODE_START)].map((match) => match.index);
    const at = starts.find((index) => index >= first && index <= head) ?? head;
    const code = extractSettingsCode(value.slice(at, at + added));
    if (code) {
      return { code, text: code };
    }
  }
  const code = extractSettingsCode(value);
  return { code: code === extractSettingsCode(before) ? null : code, text: value };
};
