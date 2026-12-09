import { recommended } from '@effect/tsgo/oxlint-presets';
import nkzw from '@nkzw/oxlint-config';
import { defineConfig } from 'vite-plus';

// Effect's recommended rules (@effect/tsgo, which `prepare` patches into the
// Oxlint and the type-aware linter, tsrs, that vite-plus bundles), every one
// an error: the preset makes most of them warnings, and `vp check` passes on
// warnings.
const effect = {
  ...recommended,
  rules: Object.fromEntries(
    Object.entries(recommended.rules ?? {}).map(([rule, level]) => [
      rule,
      level === 'warn' ? 'error' : level,
    ]),
  ),
};

export default defineConfig({
  fmt: {
    ignorePatterns: [
      // Third-party agent skills stay byte-identical to their source.
      '.agents/',
      '.claude/',
      '.pi/',
      'coverage/',
      'dist/',
      'dist-electron/',
      'out/',
      'output/branding/',
      'apps/desktop/out/',
      'pnpm-lock.yaml',
      'apps/ios/.expo/',
      'apps/ios/ios/',
    ],
    singleQuote: true,
  },
  lint: {
    extends: [nkzw, effect],
    ignorePatterns: [
      '.agents/',
      '.claude/',
      '.pi/',
      'coverage/',
      'dist/',
      'dist-electron/',
      'out/',
      'output/branding/',
      'apps/desktop/out/',
      'apps/ios/.expo/',
      'apps/ios/ios/',
      'vite.config.ts.timestamp-*',
    ],
    // Type-aware rules (tsrs, vite-plus's Rust port of the TypeScript 7
    // compiler `pnpm typecheck` runs) for what the type checker accepts but is still
    // wrong: a promise nobody waits for, `[object Object]` in a message.
    options: { typeAware: true },
    overrides: [
      {
        env: { node: true },
        files: ['apps/web/**/*.astro'],
        globals: { Astro: 'readonly' },
      },
      {
        env: {
          browser: true,
        },
        // The brand preview's script and the website's inline head script.
        files: ['brand/preview/*.js', 'apps/web/src/inline/*.js'],
      },
      {
        env: {
          node: true,
        },
        files: [
          '**/*.cjs',
          'apps/ios/app.config.js',
          'apps/ios/metro.config.js',
          'apps/ios/react-native.config.js',
        ],
        rules: {
          'typescript/no-require-imports': 'off',
        },
      },
      {
        files: ['apps/desktop/electron/**'],
        rules: {
          // Electron main logs to stdout by design.
          'no-console': 'off',
        },
      },
      {
        // A page function (e2e/page.ts) reaches the page as its own source:
        // a helper it defines inside has to stay inside, never be hoisted.
        files: ['apps/desktop/e2e/**'],
        rules: {
          'unicorn/consistent-function-scoping': 'off',
        },
      },
      {
        // The dictation worklet runs in an AudioWorkletGlobalScope:
        // registerProcessor and AudioWorkletProcessor are its globals.
        files: ['apps/desktop/public/*.worklet.js'],
        globals: { AudioWorkletProcessor: 'readonly', registerProcessor: 'readonly' },
      },
      {
        // Maestro runScript files: GraalJS with `http`, `json`, `output`
        // and every flow/env variable as bare globals.
        files: ['apps/ios/e2e/live/scripts/*.js'],
        rules: {
          'no-undef': 'off',
        },
      },
      {
        env: {
          node: true,
        },
        // Repo CLI scripts talk through stdout/stderr by design.
        files: ['scripts/*.mjs', 'scripts/*.ts'],
        rules: {
          'no-console': 'off',
        },
      },
    ],
    rules: {
      // A function's cyclomatic complexity stops at 40, with no exceptions:
      // `scripts/complexityCap.test.ts` fails on a directive that names the
      // rule, and `unicorn/no-abusive-eslint-disable` on one that names none.
      complexity: ['error', { max: 40 }],
      // A seam's members stay calls (`client.listLists()`): the bridge, its
      // fake and every caller share that one shape, and turning a thunk into
      // a value would run an implementation's eager work at construction.
      'effecttsgo/lazy-effect': 'off',
      // The rpc, sql and reactivity modules are `@stability unstable` by
      // design; Effect is pinned exactly so a minor cannot move them.
      'effecttsgo/unstable-api-usage': 'off',
      'typescript/await-thenable': 'error',
      'typescript/no-base-to-string': 'error',
      // A write left running: Expo SDK 58's File.write turned async and three
      // callers kept using it as if it were writeSync.
      'typescript/no-floating-promises': 'error',
      'typescript/no-misused-promises': 'error',
      'typescript/no-unnecessary-type-assertion': 'error',
      'typescript/only-throw-error': 'error',
      'typescript/restrict-template-expressions': 'error',
    },
  },
  staged: {
    '*': 'vp check --fix',
  },
  test: {
    // The live run's shared scratch calendars and lists, created once (Google
    // caps calendar creation per account and day).
    globalSetup: process.env['GOOGLE_LIVE'] ? ['packages/sync/src/live/globalSetup.ts'] : [],
    hookTimeout: process.env['GOOGLE_LIVE'] ? 120_000 : 10_000,
    // `GOOGLE_LIVE=1`: the real-account suite (packages/sync/src/live), never
    // part of `pnpm test` — it needs a refresh token and writes to Google.
    include: process.env['E2E']
      ? ['apps/desktop/e2e/**/*.e2e.ts']
      : process.env['GOOGLE_LIVE']
        ? ['packages/sync/src/live/**/*.live.ts']
        : [
            'packages/*/src/**/*.test.{ts,tsx}',
            'apps/desktop/e2e/**/*.test.ts',
            'apps/desktop/electron/**/*.test.{ts,tsx}',
            'apps/desktop/renderer/**/*.test.{ts,tsx}',
            'apps/ios/src/**/*.test.{ts,tsx}',
            'apps/ios/e2e/ci/**/*.test.ts',
            'apps/web/{scripts,src}/**/*.test.{ts,tsx}',
            'scripts/**/*.test.ts',
          ],
    // One Electron app at a time: the spec files each launch their own,
    // and two starting together on a small CI runner raced each other
    // (lazy Electron binary download, CPU) into "CDP page target not found".
    // Live files run one at a time too: one account, and Google throttles
    // secondary-calendar creation.
    fileParallelism: !(process.env['E2E'] || process.env['GOOGLE_LIVE']),
    // One retry for the e2e specs: a runner hiccup (CDP attach, a slow
    // first paint) used to cost a full macOS job rerun. Never for live
    // files — a retry repeats real writes.
    retry: process.env['E2E'] ? 1 : 0,
    testTimeout: process.env['E2E'] ? 60_000 : process.env['GOOGLE_LIVE'] ? 300_000 : 5000,
  },
});
