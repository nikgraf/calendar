# Effect v4 notes

Every `effect*` package is pinned exactly to **4.2.1** through the pnpm
catalog, and Dependabot ignores them: the modules this app leans on
hardest (rpc, sql, http, reactivity) are still tagged `@stability
unstable` and may break in a minor release, so every bump is a deliberate,
all-packages-together change. v4 is a substantial break from v3; this is
the catalog of differences and traps we hit, each as symptom → cause →
fix. Tests import the runner from `vite-plus/test`; `@effect/vitest`
resolves the same `vitest` through the workspace override.

## API renames / removals

- **`Effect.fork` / `Effect.forkDaemon` don't exist.** Use
  `Effect.forkChild` (scoped to parent), `Effect.forkDetach` (daemon-like),
  or `Effect.forkIn`.
- **`Effect.dieMessage` is gone.** Symptom: `TypeError: yield*
  (intermediate value)... is not iterable` at the call site (the undefined
  import is invoked, then yield\*ed). Use `Effect.die(new Error('…'))`.
- **`HttpClientRequest.del` is now `delete`** (exported keyword-style:
  `HttpClientRequest.delete`).
- **A request's `urlParams.params` values are typed `string | Redacted`**
  (after 4.0.1): code that reads the query as plain strings no longer
  typechecks, and would get the wrapper if a caller passed one. Read it
  through `UrlParams.toString(request.urlParams)`, which unwraps them as
  the real client does (`packages/sync/src/testing/fakeGoogle.ts`).
- **`RpcClient.FromGroup` is a module-level type**, not nested under a
  namespace.
- **No `it.scoped` in @effect/vitest** — `it.effect` already provides a
  Scope.
- `Schema.isLengthBetween` became `Schema.isBetweenLength`.

## Service / Layer patterns

- `Context.Tag` and `Effect.Service` are gone. Services are declared as
  two-stage classes:
  ```ts
  class Foo extends Context.Service<Foo, FooShape>()('pkg/Foo') {}
  ```
- `Layer.effect` is **curried**: `Layer.effect(Foo)(makeEffect)`.
- `Layer.mergeAll(a, b)` does **not** feed dependencies between siblings —
  use `Layer.provide` / `Layer.provideMerge` chains when one layer needs
  another.
- A service's long-lived loop (a poll, a native change feed, a
  `Reactivity.stream` consumer) forks into its layer's scope:
  `Effect.forkScoped` while the layer builds, or `Effect.forkIn(scope)`
  from a later `start`, with `scope = yield* Effect.scope` taken in
  `make` (`Layer.effect` supplies it). A `start` is `Effect.cached`, so a
  second call starts nothing. A `forkDetach`ed loop outlived its layer
  (a test's kept running after the test) and every `start` added another
  set (`packages/sync/src/lifetimes.test.ts`).

## Schema

- Lives at `effect/Schema`. `Schema.Literals` takes an **array**
  (`Schema.Literals(['a', 'b'])`). Decoding via
  `Schema.decodeUnknownEffect` / `decodeUnknownSync`, encoding via
  `Schema.encodeSync`. Error classes: `Schema.TaggedError`, never
  `Data.TaggedError` (Oxlint's `prefer-schema-tagged-error`), with the
  brand like every Schema class
  (`Schema.TaggedError<X, { readonly brand: unique symbol }>()('X', {...})`,
  or `schema-class-missing-brand` fails), built with `X.make(...)`; a
  `cause` field is `Schema.Defect()`.
- JSON inside Effect code goes through Schema:
  `Schema.fromJsonString(schema)`. `Schema.UnknownFromJsonString` is
  internal in 4.2.1 and missing from the types; use
  `Schema.fromJsonString(Schema.Unknown)`.
- `Schema.Class` instances spread cleanly (`X.make({ ...existing, field })`)
  — used everywhere for record updates.
- With `exactOptionalPropertyTypes`, building values for
  `Schema.optional(...)` fields sometimes needs conditional spreads
  (`...(v === undefined ? {} : { v })`) instead of `v: maybeUndefined`.

## Reactivity / atoms

- The Reactivity **class and its `layer`** live at the deep path
  `effect/reactivity/Reactivity` (the barrel `effect/reactivity` exposes
  the namespace, and `layer` is a module-level export, not a static).
- `Atom.family` memoizes per key **forever** — unbounded key spaces leak.
  We use a 32-entry LRU for range and query atoms instead
  (`boundedAtomCache` in `packages/app-state/src/atoms.ts`).
- `AsyncResult.value(result)` carries the previous success during a
  refetch — the hooks read it so lists never flicker to empty.
- `Atom.withReactivity` stops listening the moment its atom goes unread,
  while the query beneath keeps its value for the registry's idle time
  (atom-react's `defaultIdleTTL`, 400 ms): an invalidation in that time is
  lost, and a read soon after returns the value from before it, with no
  refetch pending. Reads go through `reactive([keys])` (atoms.ts), which
  gives the query an idle time of 0 first, so a query read again is
  fetched again.
- Mutations are `runtime.fn(effectFn, { reactivityKeys })`; reads are
  `runtime.atom(effect).pipe(reactive([keys]))`. `Atom.fn` runs
  latest-wins, so each mutation _call_ gets its own fn atom
  (`runMutation`) — a second quick call would otherwise interrupt the
  first and both read its result.
- `Reactivity.mutation(keys, effect)` invalidates after the effect;
  `invalidate`/`invalidateUnsafe` fire listeners directly.
- A Reactivity a layer captured at build time fires at once inside
  `sql.withTransaction`: mid-transaction, and for writes that roll back.
  Invalidations of rows written to SQLite go through
  `yield* committedReactivity` (`packages/db/src/committedReactivity.ts`),
  which sends each key through `sql.afterCommit`: at once outside a
  transaction, after the outermost commit inside one, never on rollback.
  State a rollback does not undo (EventKit, an in-memory snapshot, a
  notice) invalidates through the plain Reactivity, at once; so does a
  service that only listens (`stream`, `registerUnsafe`). A fiber forked
  inside a transaction that runs on after it ended can't use either: its
  SQL fails with a typed `SqlError`, and an invalidation it registers
  dies ("the transaction has already ended", which `Effect.ignore` does
  not catch). Ask for work after the transaction, as the op-queue kick
  does (`transactional`).

## rpc (effect/rpc)

- Groups: `RpcGroup.make(Rpc.make('name', { payload, success, error }),
  …)`; payloads may be struct-field records or Schemas; streams via
  `stream: true`.
- Custom transports implement `RpcServer.Protocol` / `RpcClient.Protocol`
  with `Protocol.make` (`withRun` / `withRunClient`). A protocol record
  needs `supportsNotifications` (`true` for any transport that preserves
  message boundaries and supports server push) and must expose `codecFor`
  (forward `serialization.codecFor`, as effect's own socket/worker
  protocols do — without it the client fails at runtime with "codecFor is
  not a function"). See `packages/sync/src/rpcDuplex.ts` for the Electron
  IPC duplex pair. Routing: track requestId→clientId from `'Request'`
  frames; `'Exit'` deletes; everything else broadcasts.
- Serialization: `RpcSerialization.layerNdjson`. Pass
  `disableFatalDefects: true` to `RpcServer.layer` so handler defects
  surface as errors instead of killing the server.
- Server handlers come from `Group.toLayer({...handlers})`; normalize
  errors at the boundary (`mapToBackendError` collapses any Cause into the
  wire-format `BackendError`).

## SQL / migrations

- `SqlClient` deep import: `effect/sql/SqlClient` (the barrel re-exports
  `Migrator`, which Metro cannot parse — see below).
- `@effect/sql-sqlite-node` uses Node's built-in `node:sqlite`: no native
  module, no Electron-ABI rebuilds.
- Effect's `Migrator` uses a dynamic-import glob
  (`__rewriteRelativeImportExtension`) that **Metro cannot parse** → the
  repo has a hand-rolled `runMigrations` (`packages/db/src/migrate.ts`)
  compatible with the same `effect_sql_migrations` table.
- Migration tuples (`Migration` in `packages/db/src/migrations.ts`, typed
  in place of Effect's `ResolvedMigration`, whose loader is `any`): the
  third element is a **loader whose result is the migration effect** —
  wrap with `Effect.succeed(migrationEffect)`.
- A query's rows are decoded, never asserted: ``sql`…`.pipe(rowsOf(Row))``
  (`packages/db/src/sqlRows.ts`), not ``sql<Row>`…` `` (Oxlint's
  `sql-tagged-row-type-to-sql-schema`). A row that fails its schema dies.
  The decode runs as Effect steps, so a test that counts on a forked fiber
  not running before it yields pins that with `Scheduler.MaxOpsBeforeYield`
  (`noYield` in `mutations.move.test.ts`).
- iOS driver deep import: `@effect/sql-sqlite-react-native/SqliteClient`.

## Misc

- `Semaphore.makeUnsafe(1)` + `withPermits(1)(effect)` is the single-flight
  pattern (op queue, syncAll).
- "Run it again" without waiting is a trigger (`makeTrigger`,
  `packages/sync/src/trigger.ts`): one scoped worker over a sliding
  queue of one, so at most one run is under way and one waits. Never
  `forkDetach(effect)` per request: each parked one fiber on the gate,
  and a burst of N writes ran N drains (`mutations.test.ts`, "drain
  requests").
- `Stream.callback` + `Queue.offerUnsafe` + `Effect.acquireRelease` is the
  bridge from callback-world into a stream (the invalidations rpc).
- `cause.reasons` + `Cause.isFailReason` to dig typed failures out of a
  Cause at the rpc boundary.
- `ManagedRuntime.make(layer)` per platform entry point; top-level await
  of runtime setup is fine in the renderer, **not** in Electron main.
- Hermes lacks pieces of Intl that @js-temporal/polyfill expects
  (`Missing internal slot calendar-id`): `packages/core/src/time/intl-compat.ts`
  patches `Intl.DateTimeFormat.prototype.resolvedOptions` to include
  `calendar`/`numberingSystem`.
- A worklet (iOS UI-thread code, e.g. `packages/core/src/time/slotSelection.ts`)
  must not default a parameter to a module binding (`step = DRAG_SNAP_MINUTES`):
  the UI runtime unpacks captured values inside the body, after parameter
  defaults are evaluated, so the call throws a `ReferenceError` and a release
  build crashes. Resolve the default in the body (`step ?? DRAG_SNAP_MINUTES`);
  `apps/ios/src/workletClosures.test.ts` runs core worklets the way the UI
  runtime does.
