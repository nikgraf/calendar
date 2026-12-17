import type { BackendClient } from '@calendar/core';
import { duplexClientProtocol, type ClientFrameTransport } from '@calendar/sync/rpcDuplex';
import { Context, Effect, Fiber, Layer, ManagedRuntime, Stream } from 'effect';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { DesktopRpcs } from '../hostRpcs.ts';
import { makeHostBridge } from './hostBridge.ts';
export type {
  PrivacyState,
  SettingsFileStatus,
  SessionsState,
  ModelProviderKind,
  ModelProviderView,
  EndpointProbe,
  ProviderStatusReply,
} from '../hostRpcs.ts';

declare global {
  interface Window {
    readonly calendarBridge: ReturnType<typeof makeHostBridge>;
    readonly rpcTransport: ClientFrameTransport;
  }
}
const rpcClientProtocol = duplexClientProtocol(window.rpcTransport);

class RpcBackend extends Context.Service<
  RpcBackend,
  RpcClient.FromGroup<typeof DesktopRpcs, RpcClientError>
>()('@calendar/desktop/renderer/backend/RpcBackend') {}

const runtime = ManagedRuntime.make(
  Layer.effect(RpcBackend)(RpcClient.make(DesktopRpcs)).pipe(
    Layer.provide(rpcClientProtocol),
    Layer.provide(RpcSerialization.layerNdjson),
  ),
);

const rpcClient = await runtime.runPromise(RpcBackend);
Object.defineProperty(window, 'calendarBridge', {
  value: Object.freeze(makeHostBridge(rpcClient)),
});

/** The request/response surface the atoms consume. */
export const backend: BackendClient = rpcClient;

/** Subscribes to the typed server-push invalidation stream. */
export const subscribeInvalidations = (
  listener: (keys: ReadonlyArray<unknown>) => void,
): (() => void) => {
  const fiber = runtime.runFork(
    Stream.runForEach(rpcClient.invalidations(), (keys) => Effect.sync(() => listener(keys))),
  );
  return () => {
    void runtime.runFork(Fiber.interrupt(fiber));
  };
};
