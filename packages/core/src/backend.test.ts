import { Context, Deferred, Effect, Fiber } from 'effect';
import { describe, expect, it } from 'vite-plus/test';
import { backendMethodNames, makeDirectBackendClient, type BackendHandlers } from './backend.ts';

const stubHandlers = (run: (name: string) => Effect.Effect<unknown>) =>
  Object.fromEntries(
    backendMethodNames.map((name) => [name, () => run(name)]),
  ) as unknown as BackendHandlers;

describe('backendMethodNames (derived from the rpc group)', () => {
  it('contains every request/response rpc and never the stream rpc', () => {
    // The derivation feeds the direct client and the handler layer — if it
    // silently came back empty or picked up the stream rpc, both would
    // break at runtime while still typechecking.
    expect(backendMethodNames).not.toContain('invalidations');
    expect(backendMethodNames.length).toBeGreaterThanOrEqual(23);
    for (const name of ['addAccount', 'createEvent', 'createTask', 'syncNow', 'updateTask']) {
      expect(backendMethodNames).toContain(name);
    }
  });

  it('interrupts a direct handler with its caller', async () => {
    const started = Deferred.makeUnsafe<void>();
    let released = false;
    const handlers = stubHandlers(() =>
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.ensuring(
          Effect.sync(() => {
            released = true;
          }),
        ),
      ),
    );
    const client = makeDirectBackendClient(handlers, Effect.succeed(Context.empty()));
    await Effect.runPromise(
      Effect.gen(function* () {
        const call = yield* Effect.forkChild(client.syncNow(undefined));
        yield* Deferred.await(started);
        yield* Fiber.interrupt(call);
      }),
    );
    expect(released).toBe(true);
  });

  it('makeDirectBackendClient exposes exactly the derived methods', async () => {
    const handlers = stubHandlers((name) => Effect.succeed(name));
    const client = makeDirectBackendClient(handlers, Effect.succeed(Context.empty()));
    expect(Object.keys(client).sort()).toEqual([...backendMethodNames].sort());
    // And the wrapping is live, not just present.
    const result = await Effect.runPromise(client.syncNow(undefined));
    expect(result).toBe('syncNow');
  });
});
