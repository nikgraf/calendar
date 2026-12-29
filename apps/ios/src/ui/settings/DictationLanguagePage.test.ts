/// <reference types="node" />
import { transformFileSync } from '@babel/core';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { AUTOMATIC, listenedLocale } from '@calendar/ai';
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
const builtPage = (
  imports: Record<string, unknown>,
): { readonly useDictationLocale: () => string } => {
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
  const module = { exports: {} as { useDictationLocale: () => string } };
  vm.runInNewContext(code, {
    exports: module.exports,
    module,
    require: (specifier: string) => imports[specifier] ?? {},
  });
  return module.exports;
};

// Building the page takes a few seconds on a cold, busy machine.
it(
  'names the language picked on the page above, in the page that stays below it',
  { timeout: 30_000 },
  () => {
    let chosen = AUTOMATIC;
    // One mounted hook: what the compiler keeps between its renders.
    let memo: Array<unknown> | undefined;
    const { useDictationLocale } = builtPage({
      '../../deviceLocale.ts': { deviceLocale: () => 'en-US' },
      '../../dictationLanguages.ts': {
        dictationLanguage: { get: () => chosen, subscribe: () => () => {} },
      },
      '@calendar/ai': { AUTOMATIC, listenedLocale },
      react: { useSyncExternalStore: (_subscribe: unknown, get: () => string) => get() },
      'react/compiler-runtime': {
        c: (size: number) =>
          (memo ??= Array.from({ length: size }, () => Symbol.for('react.memo_cache_sentinel'))),
      },
    });
    expect(useDictationLocale()).toBe('en-US');
    chosen = 'de-DE';
    expect(useDictationLocale()).toBe('de-DE');
    chosen = AUTOMATIC;
    expect(useDictationLocale()).toBe('en-US');
  },
);
