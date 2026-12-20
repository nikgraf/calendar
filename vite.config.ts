import { recommended } from '@effect/tsgo/oxlint-presets';
import nkzw from '@nkzw/oxlint-config';
import { defineConfig } from 'vite-plus';
import type { OxlintConfig } from 'vite-plus/lint';
import { effectFiles } from './scripts/lint/effectFiles.ts';

// Effect's recommended rules (@effect/tsgo, which `prepare` patches into the
// Oxlint and the type-aware linter, tsrs, that vite-plus bundles), every one
// an error: the preset makes most of them warnings, and `vp check` passes on
// warnings.
//
// Beyond the preset, the rules of Effect's other presets that hold Effect
// code to Effect's own tools, also errors. Left off: the ones that would
// put Effect into plain code, which stays plain TypeScript here (Effect's
// Array/String/Record/Number over the built-ins, no `async`, no `new
// Promise`, Date/JSON/timers/console/fetch/random/uuid/`process.env` or a
// Node built-in outside an Effect, `schema-sync`, a pipeable overload on
// every exported helper), `strict-boolean-expressions` (a truthiness check
// is fine in plain code), `missed-pipeable-opportunity` (a nested schema
// constructor reads well as it is), `api-stability-leak` (the same unstable
// modules as `unstable-api-usage`, below), `prefer-barrel-import` and
// `prefer-namespace-import` (no package list: `import { Effect } from
// 'effect'` is the style) and the deprecated `prefer-schema-over-json`.
const effectBeyondPreset = [
  // Effect code: the failure a caller can name, the error type, concurrency.
  'effecttsgo/any-unknown-in-error-context',
  'effecttsgo/effect-try-without-catch',
  'effecttsgo/extends-native-error',
  'effecttsgo/instance-of-schema',
  'effecttsgo/missing-concurrency-option',
  'effecttsgo/unsafe-effect-type-assertion',
  // Inside an Effect, its own services: Clock and DateTime, Schema's JSON,
  // Random, Effect.sleep, Effect.log, Config, the HTTP client.
  'effecttsgo/crypto-random-uuid-in-effect',
  'effecttsgo/global-console-in-effect',
  'effecttsgo/global-date-in-effect',
  'effecttsgo/global-fetch-in-effect',
  'effecttsgo/global-json-in-effect',
  'effecttsgo/global-random-in-effect',
  'effecttsgo/global-timers-in-effect',
  'effecttsgo/process-env-in-effect',
  'effecttsgo/promise-all-in-effect',
  'effecttsgo/promise-race-in-effect',
  // Services, layers and errors.
  'effecttsgo/deterministic-keys',
  'effecttsgo/lazy-effect',
  'effecttsgo/missing-effect-service-dependency',
  'effecttsgo/prefer-schema-tagged-error',
  'effecttsgo/provide-merge-all-to-array',
  'effecttsgo/service-not-as-class',
  'effecttsgo/strict-effect-provide',
  // Schema and sql.
  'effecttsgo/new-schema-class',
  'effecttsgo/prefer-schema-type-property',
  'effecttsgo/schema-union-of-literals',
  'effecttsgo/sql-tagged-row-type-to-sql-schema',
  'effecttsgo/type-union-to-schema-union',
  // Generators and pipes.
  'effecttsgo/effect-do-notation',
  'effecttsgo/for-loop-push-to-for-each',
  'effecttsgo/map-map-error-to-map-both',
  'effecttsgo/nested-effect-gen-yield',
  'effecttsgo/unnecessary-arrow-block',
  'effecttsgo/yield-in-call-argument',
];
const effect = {
  ...recommended,
  rules: {
    ...Object.fromEntries(
      Object.entries(recommended.rules ?? {}).map(([rule, level]) => [
        rule,
        level === 'warn' ? 'error' : level,
      ]),
    ),
    ...Object.fromEntries(effectBeyondPreset.map((rule) => [rule, 'error' as const])),
  },
};

// Oxlint's own rules beyond @nkzw's config, which switches the correctness
// category off and picks its rules one by one. First the ones that find
// bugs here: a deprecated API, a switch that leaves out a case of its
// union (every case is named, so a new one fails until each switch
// handles it), `any` reaching typed code, and a type taken on trust: an
// `as` that narrows without looking (`no-unsafe-type-assertion`) or a `!`
// (`no-non-null-assertion`). Source checks instead: a Schema decode at the
// boundary, a guard (`isRecord`, `isOneOf`, `NonEmpty` in core's
// `guards.ts`), or a type that proves it; a disable says why the types
// can't. The `any` rules and these two are off where everything is
// `any` or a wrong guess fails on its own (tests), below. Then the
// correctness rules that find nothing today, kept so nothing slips in (a
// focused or skipped test among them, an import cycle, a mouse-only
// handler on a plain element).
//
// Left off: the rules that would put a style on plain code
// (`strict-boolean-expressions`; `prefer-nullish-coalescing`, since
// `str || fallback` means '' too), that misread this code, or that fight
// its async-free Effect style (`promise-function-async`, `require-await`,
// `no-await-in-loop`). Misreading it:
// - `no-unnecessary-condition` keeps a narrowing across an `await`, so it
//   calls the check after one dead (`if (stopped)` once a request
//   answers), and trusts the types over the runtime a polyfill probes;
// - `react/no-array-index-key` finds only lists whose place is their
//   identity: an append-only thread, a text's pieces, a month's slots;
// - `no-misused-spread` flags `X.make({ ...x, field })`, how a Schema
//   class is updated;
// - Vitest's `valid-expect` and `no-standalone-expect` don't know
//   `expect(value, message)` or `it.effect`'s generators;
// - `exhaustive-effect-dependencies` flags the deliberate triggers
//   `react/exhaustive-deps` accepts;
// - `jsx-a11y/prefer-tag-over-role` asks for a native element where a
//   custom widget is built on ARIA as it should be (a listbox, segmented
//   radios, an SVG image, a styled progress bar, a dialog);
// - `react/jsx-no-constructed-context-values`: the desktop's React
//   Compiler memoizes the value, and iOS's two are built from parts that
//   are new each render anyway (the fix there is the compiler).
const oxlintBeyondNkzw = [
  // Find bugs here.
  'typescript/no-deprecated',
  'typescript/no-non-null-assertion',
  'typescript/no-unsafe-argument',
  'typescript/no-unsafe-assignment',
  'typescript/no-unsafe-call',
  'typescript/no-unsafe-member-access',
  'typescript/no-unsafe-return',
  'typescript/no-unsafe-type-assertion',
  'typescript/prefer-optional-chain',
  'typescript/switch-exhaustiveness-check',
  // Nothing to find today.
  'block-scoped-var',
  'no-caller',
  'no-eval',
  'no-extend-native',
  'no-iterator',
  'no-param-reassign',
  'no-sequences',
  'no-unassigned-vars',
  'no-unneeded-ternary',
  'no-unreachable-loop',
  'no-useless-assignment',
  'no-useless-concat',
  'no-useless-constructor',
  'node/no-exports-assign',
  'radix',
  ...[
    'default',
    'named',
    'namespace',
    'no-absolute-path',
    'no-cycle',
    'no-empty-named-blocks',
    'no-named-as-default',
    'no-self-import',
  ].map((rule) => `import/${rule}`),
  ...[
    'alt-text',
    'anchor-has-content',
    'anchor-is-valid',
    'aria-activedescendant-has-tabindex',
    'aria-props',
    'aria-proptypes',
    'aria-role',
    'aria-unsupported-elements',
    'autocomplete-valid',
    'click-events-have-key-events',
    'control-has-associated-label',
    'heading-has-content',
    'html-has-lang',
    'iframe-has-title',
    'img-redundant-alt',
    'interactive-supports-focus',
    'lang',
    'media-has-caption',
    'mouse-events-have-key-events',
    'no-access-key',
    'no-aria-hidden-on-focusable',
    'no-distracting-elements',
    'no-interactive-element-to-noninteractive-role',
    'no-noninteractive-element-interactions',
    'no-noninteractive-element-to-interactive-role',
    'no-noninteractive-tabindex',
    'no-redundant-roles',
    'no-static-element-interactions',
    'role-has-required-aria-props',
    'role-supports-aria-props',
    'scope',
    'tabindex-no-positive',
  ].map((rule) => `jsx-a11y/${rule}`),
  ...[
    'bad-array-method-on-arguments',
    'bad-match-all-arg',
    'erasing-op',
    'no-async-endpoint-handlers',
    'no-this-in-exported-function',
    'only-used-in-recursion',
  ].map((rule) => `oxc/${rule}`),
  ...[
    'no-multiple-resolved',
    'no-new-statics',
    'no-promise-in-callback',
    'no-return-in-finally',
    'valid-params',
  ].map((rule) => `promise/${rule}`),
  ...[
    'capitalized-calls',
    'forward-ref-uses-ref',
    'hooks',
    'iframe-missing-sandbox',
    'memo-dependencies',
    'no-danger',
    'no-deriving-state-in-effects',
    'no-did-mount-set-state',
    'no-did-update-set-state',
    'no-namespace',
    'no-object-type-as-default-prop',
    'no-this-in-sfc',
    'no-unsafe',
    'no-unstable-nested-components',
    'no-will-update-set-state',
    'void-use-memo',
  ].map((rule) => `react/${rule}`),
  ...[
    'ban-ts-comment',
    'no-array-delete',
    'no-confusing-non-null-assertion',
    'no-duplicate-type-constituents',
    'no-extraneous-class',
    'no-for-in-array',
    'no-generated-empty-object-type',
    'no-implied-eval',
    'no-meaningless-void-operator',
    'no-redundant-type-constituents',
    'no-this-alias',
    'no-unnecessary-type-arguments',
    'no-unsafe-unary-minus',
    'no-useless-empty-export',
    'restrict-plus-operands',
    'return-await',
  ].map((rule) => `typescript/${rule}`),
  ...[
    'no-accessor-recursion',
    'no-array-fill-with-reference-type',
    'no-await-in-promise-methods',
    'no-confusing-array-with',
    'no-empty-file',
    'no-instanceof-builtins',
    'no-invalid-remove-event-listener',
    'no-new-array',
    'no-single-promise-in-promise-methods',
    'no-thenable',
    'no-unnecessary-await',
    'no-useless-error-capture-stack-trace',
    'no-useless-fallback-in-spread',
    'no-useless-iterator-to-array',
    'no-useless-length-check',
    'require-module-specifiers',
  ].map((rule) => `unicorn/${rule}`),
  ...[
    'hoisted-apis-on-top',
    'no-conditional-tests',
    'no-disabled-tests',
    'no-focused-tests',
    'no-identical-title',
    'prefer-snapshot-hint',
    'require-awaited-expect-poll',
    'require-local-test-context-for-concurrent-snapshots',
    'valid-describe-callback',
    'valid-expect-in-promise',
    'valid-title',
    'warn-todo',
  ].map((rule) => `vitest/${rule}`),
];
const oxlint: OxlintConfig = {
  plugins: ['jsx-a11y', 'node', 'promise', 'vitest'],
  rules: Object.fromEntries(oxlintBeyondNkzw.map((rule) => [rule, 'error' as const])),
};

// Hermes, the iPhone's JavaScript engine, has none of the array methods
// that return a changed copy: a call is "undefined is not a function"
// there, while Node's unit tests and the desktop pass. Three of them in
// the queue's own code failed every save on the iPhone (#374), and only
// its e2e said so. The fourth, `with`, is left out: the name is too
// common to restrict on its own.
const hermesLacks = Object.entries({
  toReversed: 'reverse',
  toSorted: 'sort',
  toSpliced: 'splice',
}).map(([property, inPlace]) => ({
  message: `Hermes, the iPhone's JavaScript engine, has no ${property} (#374): ${inPlace} a copy, \`const copy = [...list]; copy.${inPlace}(…)\`.`,
  property,
}));

// One migration runner for both apps, `runMigrations`
// (packages/db/src/migrate.ts). It refuses a database that holds a
// migration this build does not know (a downgrade, another branch's
// build), where Effect's Migrator runs the ids above the latest and goes
// on. And Metro rejects the non-literal `import()` in Effect's
// `MigratorFileSystem`, which the Node SQLite package's `SqliteMigrator`
// re-exports.
const RUN_MIGRATIONS =
  'Migrate with runMigrations (packages/db/src/migrate.ts): it refuses a database with a migration this build does not know, and Metro cannot bundle Effect’s file-system loader.';
const migratorImports = [
  { importNames: ['Migrator'], message: RUN_MIGRATIONS, name: 'effect/sql' },
  { message: RUN_MIGRATIONS, name: 'effect/sql/Migrator' },
  { message: RUN_MIGRATIONS, name: 'effect/sql/MigratorFileSystem' },
  ...['@effect/sql-sqlite-node', '@effect/sql-sqlite-react-native'].flatMap((name) => [
    { importNames: ['SqliteMigrator'], message: RUN_MIGRATIONS, name },
    { message: RUN_MIGRATIONS, name: `${name}/SqliteMigrator` },
  ]),
];

// An effect is for what lives outside React, and the hooks that wrap it
// exist once (`effectFiles`). In a screen it is mostly a load, a ref kept
// current or the next step after a state change, and each has a better
// home. `react/set-state-in-effect` and its neighbours catch the plain
// cases; a step taken through a callback or `useEffectEvent` passes them.
const effectImports = [
  {
    // `default`: the whole of React, its effects included (`React.useEffect`).
    importNames: ['default', 'useEffect', 'useInsertionEffect', 'useLayoutEffect'],
    message:
      'Load with useLoaded, keep a value current with useLatest (@calendar/app-state), and take the next step in the handler or reducer that changed the state. A new hook for something outside React joins scripts/lint/effectFiles.ts.',
    name: 'react',
  },
];

// `failureText` is the log's: it puts the error's name in front
// ("core/BackendError: …"), which 16 of the screens' files once showed
// people.
const failureTextImports = ['@calendar/core', '@calendar/core/failureText'].map((name) => ({
  importNames: ['failureText'],
  message:
    "Show a failure with errorMessage (@calendar/app-state): failureText puts the error's name in front.",
  name,
}));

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
    extends: [nkzw, effect, oxlint],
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
    // The repo's own rules (scripts/lint/solunivo.ts), each switched on
    // below where it applies.
    jsPlugins: ['./scripts/lint/solunivo.ts'],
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
        // A spec finds elements by test id, never by a class that says how
        // they look (AGENTS.md).
        files: ['apps/desktop/e2e/**'],
        rules: {
          'solunivo/no-class-selector': 'error',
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
      {
        // Plain JavaScript has no types: every value in it is `any`. Nor
        // has Vitest's `expect.stringContaining` and the other asymmetric
        // matchers, typed `any` so they fit any field. And in a test, a `!`
        // or an `as` that guesses wrong fails the test, which is the check
        // (`results[0]!`, an e2e page function's `$.el(…)!`). A test's
        // error text is read only in its own failure, and a page function
        // runs in the page, where no import reaches: `String()` of an
        // `unknown` stays allowed there, an object of known type does not;
        // and JavaScript cannot write `: unknown` on a callback's error.
        files: [
          '**/*.js',
          '**/*.cjs',
          '**/*.mjs',
          '**/*.test.{ts,tsx}',
          '**/*.e2e.ts',
          '**/*.live.ts',
          'apps/desktop/e2e/**',
        ],
        rules: {
          'typescript/no-base-to-string': 'error',
          'typescript/no-non-null-assertion': 'off',
          'typescript/no-unsafe-argument': 'off',
          'typescript/no-unsafe-assignment': 'off',
          'typescript/no-unsafe-call': 'off',
          'typescript/no-unsafe-member-access': 'off',
          'typescript/no-unsafe-return': 'off',
          'typescript/no-unsafe-type-assertion': 'off',
          'typescript/use-unknown-in-catch-callback-variable': 'off',
        },
      },
      {
        // A test is its own entry point: it provides the layers it runs on,
        // and `expect(yield* effect)` is how it reads a result.
        files: ['**/*.test.{ts,tsx}', '**/*.e2e.ts', '**/*.live.ts', 'apps/desktop/e2e/**'],
        rules: {
          'effecttsgo/strict-effect-provide': 'off',
          'effecttsgo/yield-in-call-argument': 'off',
        },
      },
      {
        // The source the iOS bundle can be built from (`hermesLacks`,
        // above), the fakes under `testing/` and the e2e fixtures included:
        // the iOS backend imports them for its fixture and live wiring. Only
        // what runs under Node alone is left out: tests, the live suite and
        // the iOS e2e's CI scripts. Nor do the desktop and the website run
        // on Hermes.
        excludeFiles: [
          '**/*.test.{ts,tsx}',
          '**/*.live.ts',
          'packages/sync/src/live/**',
          'apps/ios/e2e/ci/**',
        ],
        files: ['packages/*/src/**/*.{ts,tsx}', 'apps/ios/**/*.{ts,tsx}'],
        rules: {
          'no-restricted-properties': ['error', ...hermesLacks],
        },
      },
      {
        // The screens, and the state behind them, show a failure with
        // `errorMessage` (`failureTextImports`). An override's options
        // replace the rule's own, so the others are named again.
        files: [
          'apps/desktop/renderer/**',
          'apps/ios/app/**',
          'apps/ios/src/ui/**',
          'packages/app-state/src/**',
        ],
        rules: {
          'no-restricted-imports': [
            'error',
            { paths: [...migratorImports, ...failureTextImports, ...effectImports] },
          ],
        },
      },
      {
        // The files that still have an effect: what the screens may not
        // import, less `effectImports`. After the screens' override, so
        // that it wins.
        files: [...effectFiles],
        rules: {
          'no-restricted-imports': [
            'error',
            { paths: [...migratorImports, ...failureTextImports] },
          ],
        },
      },
    ],
    rules: {
      // A function's cyclomatic complexity stops at 40, with no exceptions:
      // `scripts/noExceptions.test.ts` fails on a directive that names the
      // rule, and `unicorn/no-abusive-eslint-disable` on one that names none.
      complexity: ['error', { max: 40 }],
      // The rpc, sql and reactivity modules are `@stability unstable` by
      // design; Effect is pinned exactly so a minor cannot move them.
      'effecttsgo/unstable-api-usage': 'off',
      // A label wraps its control here, sometimes our own input component,
      // with its text a span or two down.
      'jsx-a11y/label-has-associated-control': [
        'error',
        { controlComponents: ['ReminderTimeInput'], depth: 3 },
      ],
      // `migratorImports` and `effectImports`, above.
      'no-restricted-imports': ['error', { paths: [...migratorImports, ...effectImports] }],
      // @nkzw's options, with unused arguments checked too: a parameter
      // nobody reads (a prop the caller passes for nothing) is flagged
      // unless a later one is used or its name starts with `_`.
      'no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          fix: { imports: 'safe-fix', variables: 'off' },
          varsIgnorePattern: '^_',
        },
      ],
      'typescript/await-thenable': 'error',
      // Errors read through `failureText` or, shown to a person,
      // `errorMessage` (core's `failureText.ts`), never `String()`: a
      // caught value is `unknown`, and a plain object in it reads
      // `[object Object]`. `checkUnknown` flags `String()` and `${}` on an
      // `unknown` too, where the rule otherwise looks away.
      'typescript/no-base-to-string': ['error', { checkUnknown: true }],
      // A write left running: Expo SDK 58's File.write turned async and three
      // callers kept using it as if it were writeSync.
      'typescript/no-floating-promises': 'error',
      'typescript/no-misused-promises': 'error',
      'typescript/no-unnecessary-type-assertion': 'error',
      'typescript/only-throw-error': 'error',
      // A caught value passed on as it came is fine, as `only-throw-error`
      // allows rethrowing it.
      'typescript/prefer-promise-reject-errors': ['error', { allowThrowingUnknown: true }],
      'typescript/restrict-template-expressions': 'error',
      // TypeScript types what a Promise's `.catch` callback, or `.then`'s
      // second, is given as `any`, and `String()` of an `any` is no finding
      // of `no-base-to-string` above. Written `: unknown`, it is one.
      'typescript/use-unknown-in-catch-callback-variable': 'error',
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
    // `GOOGLE_LIVE=1`: the Google scenarios (packages/sync/src/live) alone,
    // on the real test account (a refresh token, writes to Google). Without
    // it they run on the fake Google among the unit tests.
    include: process.env['E2E']
      ? ['apps/desktop/e2e/**/*.e2e.ts']
      : process.env['GOOGLE_LIVE']
        ? ['packages/sync/src/live/**/*.live.ts']
        : [
            'packages/*/src/**/*.test.{ts,tsx}',
            // The Google scenarios, on the fake here (`googleScenario`).
            'packages/sync/src/live/**/*.live.ts',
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
