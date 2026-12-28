# Effect v4 notes

Update the Effect packages together in [the catalog](../pnpm-workspace.yaml).
RPC, SQL, HTTP and Reactivity can change in minor releases. For lint and editor
setup, see [platform notes](platform-notes.md#lint-and-type-checks).

## Execution boundaries

Keep workflows as Effects. Adapt native Promises once with `Effect.tryPromise`
and run the workflow at the UI or host boundary. For in-process requests,
provide the managed runtime's `contextEffect` so caller interruption reaches
the handler. Keep long-lived workers in the service layer's scope instead.

A `ManagedRuntime` keeps a failed layer build: every later run rejects with
the same error, and the layer is not built again. So a failed start is said
once, where the app starts (the Mac's `host.ready` dialog, the iPhone's
`startSync` answer, read from `runtime.context()`), and retrying takes a new
process.

## Services and lifetimes

```ts
class Foo extends Context.Service<Foo, FooShape>()('pkg/Foo') {}
```

- Build with `Layer.effect(Foo)(makeEffect)`. `Layer.mergeAll` combines siblings but does not supply dependencies between them. Use `Layer.provide` or `Layer.provideMerge` for that.
- Use `Effect.forkChild` for work tied to the parent. For service loops, use `Effect.forkScoped` during construction. For a later `start`, capture `yield* Effect.scope` in the layer, use `Effect.forkIn(scope)` and cache the start with `Effect.cached`. Detaching a loop lets it outlive the service.
- To ask for a run again without waiting, use [makeTrigger](../packages/sync/src/trigger.ts): one scoped worker over a sliding queue of one, so one run is under way and one waits at most. Never `forkDetach` per request: each parks a fiber and repeats the same work.
- To serialize work, use `Semaphore.makeUnsafe(1)` with `withPermits(1)`. For callback streams, register and release the listener with `Effect.acquireRelease` inside `Stream.callback`.
- Use `it.effect` from `@effect/vitest` for scoped tests. Import the regular runner from `vite-plus/test`.

## Schemas and errors

- Decode unknown input with `Schema.decodeUnknownEffect` or `decodeUnknownSync`. For JSON use `Schema.fromJsonString(schema)`, even for `Schema.Unknown`.
- Decode base64url text (a JWT segment) with `decodeString` from `effect/encoding/Base64Url`: it reads the bytes as UTF-8 and takes missing padding. `atob` gives one character per byte, so "José" turns into "JosÃ©".
- Use `Schema.Literals(['a', 'b'])` and `Schema.isBetweenLength`. Omit absent optional properties instead of assigning `undefined`.
- Use branded `Schema.TaggedError` classes and `Schema.Defect()` for a cause. Construct and update records with `X.make({ ...existing, field })`.
- Inspect `cause.reasons` with `Cause.isFailReason` for typed failures. Use `Effect.die(new Error(message))` for defects, not expected errors.
- HTTP: use `HttpClientRequest.delete`. Query values may be `Redacted`. Serialize with `UrlParams.toString(request.urlParams)` rather than casting to strings.

## SQL and migrations

Migrate with [runMigrations](../packages/db/src/migrate.ts), never Effect's
`Migrator`: ours refuses a database that holds a migration this build does not
know, and Metro rejects the dynamic `import()` in Effect's `MigratorFileSystem`,
which `@effect/sql-sqlite-node/SqliteMigrator` re-exports. The lint
(`no-restricted-imports` in `vite.config.ts`) rejects every import of them.
Use `effect/sql/SqlClient` and `@effect/sql-sqlite-react-native/SqliteClient`.
The third migration tuple entry loads the effect:
`Effect.succeed(migrationEffect)`. Mac builds use `@effect/sql-sqlite-node`
with Node's built-in SQLite.

Decode rows with ``sql`…`.pipe(rowsOf(Row))``. A generic type on the SQL
tag would only assert the result. A schema mismatch is a defect.

## Reactivity and atoms

Import `Reactivity` and `layer` from `effect/reactivity/Reactivity`.
Choose when to notify listeners based on what can roll back:

- **SQLite writes:** use `yield* committedReactivity`. It calls `sql.afterCommit` so listeners see only committed data. Outside a transaction it notifies immediately.
- **Writes a sync pass repeats:** use `changes` with a statement ending in `RETURNING 1` (`wroteRows`), and give an upsert's `DO UPDATE` a `WHERE` that compares the content columns. A pass that finds everything as it was then notifies nobody. Every 90 s pass relists Apple's calendars and a Reminders snapshot, Google's task lists follow at [their pace](architecture.md#sync-engine), and each notice makes views, mirrors and the search index read again.
- **EventKit, memory and notices:** use plain Reactivity. A SQL rollback cannot undo these changes. Use it for listeners too.
- **Background work:** ask for it after the transaction ends, as `transactional` asks the op-queue drain. A fiber that inherits a finished transaction cannot query it or register notifications.

In [atoms.ts](../packages/app-state/src/atoms.ts), use `reactive([keys])`
for queries. It sets idle time to zero so an unobserved query cannot miss an
invalidation and return stale data. Use `AsyncResult.value` to show the last
success during refresh. Use `boundedAtomCache` for ranges and searches;
`Atom.family` retains every key.

Use `runMutation` for writes. Each call needs its own function atom because
`Atom.fn` interrupts the previous call when another starts.

## RPC

Define payload, success and error schemas with `Rpc.make`. Use `stream: true`
for streams. Build handlers with `Group.toLayer` and normalize failures with
`mapToBackendError`. Set `disableFatalDefects: true` so one defect does not
stop the server.

Custom protocols must declare `supportsNotifications` and forward
`serialization.codecFor`. The [desktop transport](../packages/sync/src/rpcDuplex.ts)
uses newline-delimited JSON. Track each request's client until `Exit` and
broadcast notifications to all clients.
