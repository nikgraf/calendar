import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

/**
 * Tailwind's own palette (`bg-amber-50`, `text-red-600`, `text-white`, …)
 * looks the same in both appearances: a box drawn with it stays a bright
 * box in dark mode, and the theme's text on it all but vanishes. The
 * renderer draws with the brand tokens brand/tokens/tailwind.css maps (`bg-surface-raised`,
 * `text-danger`, `text-on-warning`, …). Black is left alone: a scrim dims
 * in either appearance.
 */
const RAW_PALETTE =
  /-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)\b|\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|decoration|caret)-white\b/;

/**
 * A text action that draws its own hover underline (`text-primary
 * hover:underline`, the look before the shared ones): since `primary` is
 * the text's own charcoal, that reads as plain text until hovered. The
 * link and action looks in `ui/buttonStyles.ts` add the missing cue. A
 * bare `text-primary` button still passes; this only keeps the old idiom
 * from coming back.
 */
const OWN_TEXT_ACTION = /\bhover:underline\b/;

/**
 * A control's own keyboard-focus ring (`focus-visible:ring-2
 * focus-visible:ring-focus`, the look before App.css drew one ring for
 * every control): it is not the Mac's, and the controls without one were
 * left with the engine's. `outline-none` stays the way to opt out, and a
 * wrapper that draws the ring for its field uses the `focus-ring` utility.
 * Any focus variant counts (`focus:`, `has-[input:focus-visible]:`,
 * `[&:focus-visible]:`), before a ring, an inset ring or an outline.
 */
const OWN_FOCUS_RING =
  /focus(?:-visible|-within)?\]?:(?:inset-)?(?:ring|outline)\b(?!-(?:none|hidden)\b)/;

const sources = (): ReadonlyArray<string> =>
  readdirSync(import.meta.dirname, { encoding: 'utf8', recursive: true }).filter(
    (path) => /\.tsx?$/.test(path) && !path.includes('.test.'),
  );

/** Every source line `pattern` matches, as `path:line: text`. */
const linesMatching = (pattern: RegExp, paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  paths.flatMap((path) =>
    readFileSync(join(import.meta.dirname, path), 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        pattern.test(line) ? [`${path}:${String(index + 1)}: ${line.trim()}`] : [],
      ),
  );

describe('renderer colors', () => {
  it('come from the brand tokens, never from Tailwind’s palette', () => {
    expect(linesMatching(RAW_PALETTE, sources())).toEqual([]);
  });
});

describe('renderer text actions', () => {
  it('leave hover underlines to the shared link and action looks', () => {
    const paths = sources().filter((path) => path !== join('ui', 'buttonStyles.ts'));
    expect(linesMatching(OWN_TEXT_ACTION, paths)).toEqual([]);
  });
});

describe('renderer focus rings', () => {
  it('are left to the one rule in App.css', () => {
    expect(linesMatching(OWN_FOCUS_RING, sources())).toEqual([]);
  });

  it('are recognised in the forms a control used to draw its own with', () => {
    for (const own of [
      'focus:ring-2 focus:ring-focus',
      'outline-none focus-visible:ring-2',
      'focus-visible:outline-2 focus-visible:outline-focus',
      'focus-within:ring-focus',
      'has-[input:focus]:ring-2',
      'has-[input:focus-visible]:ring-2',
      'has-[:focus-within]:ring-2',
      '[&:focus-visible]:ring-focus',
      'group-focus-visible:ring-focus',
      'focus-visible:inset-ring-2',
      'focus-visible:ring',
      'focus-visible:outline',
    ]) {
      expect(own).toMatch(OWN_FOCUS_RING);
    }
    for (const fine of [
      'focus-visible:outline-none',
      'focus-visible:outline-hidden',
      'has-[input:focus]:focus-ring',
      'focus-within:focus-ring',
      'group-focus-visible:focus-ring',
      'outline-none focus-visible:underline',
      'ring-2 ring-focus',
    ]) {
      expect(fine).not.toMatch(OWN_FOCUS_RING);
    }
  });
});
