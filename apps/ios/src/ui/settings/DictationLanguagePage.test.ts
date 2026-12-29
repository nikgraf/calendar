/// <reference types="node" />
import { transformFileSync } from '@babel/core';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { AUTOMATIC, listenedLocale, secondAfter } from '@calendar/ai';
import { expect, it } from 'vite-plus/test';

const PAGE = path.resolve(import.meta.dirname, 'DictationLanguagePage.tsx');

/** What Expo's Metro transformer says of a release build with `experiments.reactCompiler` on (app.json). */
const METRO = {
  engine: 'hermes',
  isDev: false,
  name: 'metro',
  platform: 'ios',
  supportsReactCompiler: true,
};

/**
 * The page's module as Expo builds it for the app, the React Compiler
 * included: it keeps a value it takes for constant from the first render
 * on, which the source alone does not show.
 */
interface Page {
  readonly useDictationLocale: () => string | undefined;
  readonly useSecondLanguage: () => string;
}

const builtPage = (imports: Record<string, unknown>): Page => {
  const require = createRequire(import.meta.url);
  const expo = createRequire(require.resolve('expo/package.json'));
  const result = transformFileSync(PAGE, {
    babelrc: false,
    caller: METRO,
    configFile: false,
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
    presets: [expo.resolve('babel-preset-expo')],
  });
  const code = result?.code ?? '';
  expect(code).toContain('react/compiler-runtime');
  const module = { exports: {} as Page };
  vm.runInNewContext(code, {
    exports: module.exports,
    module,
    require: (specifier: string) => imports[specifier] ?? {},
  });
  return module.exports;
};

/** The page as built, over a choice and an Automatic language the test sets. */
const pageOver = (state: { automatic: string | undefined; chosen: string; second?: string }) => {
  // One mounted hook: what the compiler keeps between its renders.
  let memo: Array<unknown> | undefined;
  return builtPage({
    '../../automaticLanguage.ts': {
      automaticLanguage: { get: () => state.automatic, subscribe: () => () => {} },
    },
    '../../dictationLanguages.ts': {
      dictationLanguage: { get: () => state.chosen, subscribe: () => () => {} },
      secondLanguage: { get: () => state.second ?? AUTOMATIC, subscribe: () => () => {} },
    },
    '@calendar/ai': { AUTOMATIC, listenedLocale, secondAfter },
    react: {
      useSyncExternalStore: (_subscribe: unknown, get: () => string | undefined) => get(),
    },
    'react/compiler-runtime': {
      c: (size: number) =>
        (memo ??= Array.from({ length: size }, () => Symbol.for('react.memo_cache_sentinel'))),
    },
  });
};

// Building the page takes a few seconds on a cold, busy machine.
it(
  'names the language picked on the page above, in the page that stays below it',
  { timeout: 30_000 },
  () => {
    const state = { automatic: 'en-US' as string | undefined, chosen: AUTOMATIC };
    const { useDictationLocale } = pageOver(state);
    expect(useDictationLocale()).toBe('en-US');
    state.chosen = 'de-DE';
    expect(useDictationLocale()).toBe('de-DE');
    state.chosen = AUTOMATIC;
    expect(useDictationLocale()).toBe('en-US');
  },
);

it(
  'names nothing under Automatic until the iPhone’s language is known, then that language',
  { timeout: 30_000 },
  () => {
    const state = { automatic: undefined as string | undefined, chosen: AUTOMATIC };
    const { useDictationLocale } = pageOver(state);
    // The recogniser's languages are asked for: no language is shown meanwhile.
    expect(useDictationLocale()).toBeUndefined();
    // A German iPhone, though the app itself runs in English.
    state.automatic = 'de-DE';
    expect(useDictationLocale()).toBe('de-DE');
    // A picked language never waits for Automatic's.
    state.automatic = undefined;
    state.chosen = 'en-GB';
    expect(useDictationLocale()).toBe('en-GB');
  },
);

it(
  'takes a second language picked in the language listened in as Automatic',
  { timeout: 30_000 },
  () => {
    const state = {
      automatic: undefined as string | undefined,
      chosen: AUTOMATIC,
      second: 'de-AT',
    };
    const { useSecondLanguage } = pageOver(state);
    // Not known yet what Automatic listens in: as picked.
    expect(useSecondLanguage()).toBe('de-AT');
    // A German iPhone: a second reading in German would repeat the first.
    state.automatic = 'de-DE';
    expect(useSecondLanguage()).toBe(AUTOMATIC);
    state.chosen = 'en-GB';
    expect(useSecondLanguage()).toBe('de-AT');
    state.chosen = 'de-CH';
    expect(useSecondLanguage()).toBe(AUTOMATIC);
  },
);
