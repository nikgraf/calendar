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
 * An action drawn as text that underlines under the pointer
 * (`text-primary hover:underline`): since `primary` is the text's own
 * charcoal, it reads as plain text until hovered. An action is a `Button`
 * (ui/Button.tsx), which always has a face; the one text link, inside a
 * sentence, is underlined all the time (`TEXT_LINK_CLASS`). A bare
 * `text-primary` button still passes; this only keeps the old idiom from
 * coming back.
 */
const HOVER_ONLY_UNDERLINE = /\bhover:underline\b/;

/**
 * A field is `fill`, a tone off its ground, and never has an edge: the
 * edge belongs to the buttons beside it (ui/buttonStyles.ts), and a white
 * box with a border reads as one of them.
 */
const EDGE = /(?<![\w:-])border(?!-0\b)(?:-[\w/]+)?(?![\w-])/;
const FIELD_TAG = /<(?:input|select|textarea)\b/g;

/** The opening tag that starts at `from`, up to its own `>`. */
const openingTag = (source: string, from: number): string => {
  let depth = 0;
  let quote = '';
  for (let at = from; at < source.length; at += 1) {
    const char = source.charAt(at);
    if (quote !== '') {
      quote = char === quote ? '' : quote;
    } else if (depth === 0 && char === '"') {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (depth === 0 && char === '>') {
      return source.slice(from, at + 1);
    }
  }
  return source.slice(from);
};

/** The value of `className`, with the file's own string constants it names written out. */
const classesOf = (tag: string, source: string): string => {
  const classes = /className=(?:"([^"]*)"|\{([^}]*(?:\{[^}]*\}[^}]*)*)\})/.exec(tag);
  const text = classes?.[1] ?? classes?.[2] ?? '';
  const named = [...text.matchAll(/\b[A-Za-z_]\w*\b/g)].flatMap(([name]) => {
    const constant = new RegExp(`const ${name}\\b[^=]*=\\s*(['"\`])([^'"\`]*)\\1`).exec(source);
    return constant?.[2] === undefined ? [] : [constant[2]];
  });
  return [text, ...named].join(' ');
};

/** Every text field, select and text area drawn with a border, as `path:line: classes`. */
const borderedFields = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  paths.flatMap((path) => {
    const source = readFileSync(join(import.meta.dirname, path), 'utf8');
    return [...source.matchAll(FIELD_TAG)].flatMap((match) => {
      const classes = classesOf(openingTag(source, match.index), source);
      return EDGE.test(classes)
        ? [`${path}:${String(source.slice(0, match.index).split('\n').length)}: ${classes}`]
        : [];
    });
  });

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

describe('renderer actions', () => {
  it('are never text that underlines only under the pointer', () => {
    expect(linesMatching(HOVER_ONLY_UNDERLINE, sources())).toEqual([]);
  });
});

describe('renderer fields', () => {
  it('never have an edge', () => {
    expect(borderedFields(sources())).toEqual([]);
  });
});
