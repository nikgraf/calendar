import type { AgentPolicy } from '@calendar/agent/policy';
import type { AgentRequestView, AgentsState, AgentView } from '@calendar/agent/view';
import {
  AppBackendRpcs,
  type AppUpdateState,
  type BackendClient,
  type LessonId,
} from '@calendar/core';
import { duplexClientProtocol } from '@calendar/sync/rpcDuplex';
import { Context, Effect, Fiber, Layer, ManagedRuntime, Stream } from 'effect';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import type { SettingsPaneId } from './settingsPanes.ts';
import type {
  AssistantModelState,
  AssistantSession,
  ParakeetState,
  WordsSource,
} from '@calendar/ai';

export interface PrivacyState {
  readonly mode: 'hidden' | 'visible';
  readonly visibleUntil?: number;
}

/** Which model answers the AI features (electron/modelProvider.ts). */
export type ModelProviderKind = 'apple' | 'ollama' | 'openai';

/** The provider as Settings shows it: whether a key is set, never the key. */
export interface ModelProviderView {
  readonly baseUrl: string;
  readonly hasApiKey: boolean;
  readonly kind: ModelProviderKind;
  readonly model: string;
}

/** The model's status with who answered and, for a served model, where. */
export interface ModelStatusReply {
  readonly detail?: string;
  readonly endpoint?: string;
  readonly model?: string;
  readonly provider: ModelProviderKind;
  readonly status: string;
}

/** What a probe of an endpoint found (Settings › Test). */
export interface EndpointProbe {
  readonly error?: string;
  readonly models: ReadonlyArray<string>;
  readonly reachable: boolean;
  /** The server refused the API key (or wants one). */
  readonly unauthorized?: boolean;
}

/** Keep Assistant Sessions as main reports it (electron/assistantSessionsFile.ts). */
export interface SessionsState {
  readonly count: number;
  readonly on: boolean;
}

/** The watched settings file, as the main process reports it. */
export interface SettingsFileStatus {
  readonly error?: string;
  readonly exists: boolean;
  readonly lastAppliedAt?: number;
  readonly path: string;
}

declare global {
  interface Window {
    calendarBridge: {
      /** Links the `solunivo` command; 'cancelled' when the password dialog was. */
      agentsCommandInstall: () => Promise<'cancelled' | 'done'>;
      agentsCommandRemove: () => Promise<'cancelled' | 'done'>;
      agentsCreate: (name: string) => Promise<{ agent: AgentView; token: string }>;
      agentsDecide: (
        requestId: string,
        decision: 'approve' | 'deny',
      ) => Promise<AgentRequestView | null>;
      agentsRemove: (id: string) => Promise<void>;
      agentsRotate: (id: string) => Promise<{ token: string } | null>;
      agentsState: () => Promise<AgentsState>;
      agentsUpdate: (
        id: string,
        changes: { name?: string; policy?: AgentPolicy },
      ) => Promise<AgentView | undefined>;
      /**
       * Brings Calendar.app forward; given an event's EventKit identifier,
       * opens that event there (a series: its first occurrence), and with
       * an occurrence's slot the occurrence there, changed on its own too.
       * False when nothing opened (the e2e fixture).
       */
      appleCalendarOpen: (eventId?: string, originalStartUtc?: number) => Promise<boolean>;
      appleCalendarStatus: () => Promise<string>;
      /** The person agrees to the Assistant's model: its download starts. */
      assistantDownload: () => Promise<void>;
      assistantGenerate: (prompt: string) => Promise<{ json: string }>;
      assistantRetry: () => Promise<void>;
      assistantState: () => Promise<AssistantModelState>;
      /** Stops a Google sign-in waiting on the browser: it fails as cancelled. */
      authCancel: () => Promise<void>;
      /** 'unavailable' under CALENDAR_CAMERA=off (the e2e default): the reader offers paste only. */
      cameraAsk: () => Promise<'denied' | 'granted' | 'unavailable'>;
      /** Every QR payload in one JPEG frame; `error` when the helper could not read it. */
      cameraReadQr: (
        imageBase64: string,
      ) => Promise<{ codes: ReadonlyArray<string>; error?: string }>;
      contactsStatus: () => Promise<string>;
      logError?: (text: string) => void;
      /** `think`: a served model may reason first (find a time); Apple's model ignores it. */
      modelGenerate: (schema: unknown, prompt: string, think: boolean) => Promise<{ json: string }>;
      modelHelperStatus: () => Promise<{ helper: boolean }>;
      modelPrepareSpeech: (
        locale: string,
        other: string,
      ) => Promise<{ denied?: boolean; prepared?: boolean }>;
      modelProviderGet: () => Promise<ModelProviderView>;
      modelProviderSet: (changes: {
        apiKey?: string | null;
        baseUrl?: string;
        kind?: ModelProviderKind;
        model?: string;
      }) => Promise<ModelProviderView>;
      modelProviderTest: (candidate: {
        apiKey?: string;
        baseUrl: string;
        kind: ModelProviderKind;
      }) => Promise<EndpointProbe>;
      modelRecognizeText: (imageBase64: string) => Promise<{ text: string }>;
      modelSpeechAudio: (session: number, pcm: Uint8Array) => void;
      modelSpeechCancel: (session: number) => Promise<unknown>;
      modelSpeechCut: (session: number, mark: number) => void;
      modelSpeechFinish: (session: number) => Promise<{
        other?: string;
        /** The phrase as Parakeet read it, when dictation reads with it (ParakeetBridge.swift). */
        parakeet?: { text: string };
        segments: ReadonlyArray<{ alternatives?: ReadonlyArray<string>; text: string }>;
      }>;
      modelSpeechLanguages: (
        locale: string,
      ) => Promise<{ automatic?: string; available: ReadonlyArray<string> }>;
      modelSpeechRead: (session: number) => Promise<{
        mark?: number;
        other?: string;
        parakeet?: { text: string };
        segments: ReadonlyArray<{ alternatives?: ReadonlyArray<string>; text: string }>;
      }>;
      modelSpeechStart: (
        locale: string,
        other: string,
      ) => Promise<{ session: number; sources: ReadonlyArray<WordsSource> }>;
      modelStatus: () => Promise<ModelStatusReply>;
      onAgentsChanged: (listener: () => void) => () => void;
      /** Where the Assistant's own model stands: the state now, then every change. */
      onAssistantModel: (listener: (state: AssistantModelState) => void) => () => void;
      /** False under CALENDAR_ONBOARDING=off (the e2e default): no first run, no card. */
      onboardingEnabled: () => Promise<boolean>;
      /** A lesson the settings window asked the calendar to open; decode with `parseLessonId`. */
      onLessonOpen: (listener: (id: unknown) => void) => () => void;
      onModelProviderChanged: (listener: (view: ModelProviderView) => void) => () => void;
      /** Clicked event reminders, the one waiting first; decode with `parseNotificationTarget`. */
      onNotificationOpen: (listener: (target: unknown) => void) => () => void;
      /** Where Parakeet stands: the state now, then every change. */
      onParakeet: (listener: (state: ParakeetState) => void) => () => void;
      /** True while a screen capture runs that leaves the windows out. */
      onPrivacyCapture: (listener: (capturing: boolean) => void) => () => void;
      onPrivacyChanged: (listener: (state: PrivacyState) => void) => () => void;
      onRpcMessage: (listener: (data: string | Uint8Array) => void) => () => void;
      onSessions: (listener: (state: SessionsState) => void) => () => void;
      onSettingsFileChanged: (listener: (status: SettingsFileStatus) => void) => () => void;
      onSpeechLost: (listener: (lost: { session: number }) => void) => () => void;
      onSpeechWords: (
        listener: (words: { session: number; source: WordsSource; text: string }) => void,
      ) => () => void;
      /** Where the app's update of itself stands: the state now, then every change. */
      onUpdate: (listener: (state: AppUpdateState) => void) => () => void;
      /** Opens a Getting started lesson in the calendar window, bringing it forward. */
      openLesson: (id: LessonId) => Promise<void>;
      /** Opens the settings window (or focuses it), on `pane` when given. */
      openSettings: (pane?: SettingsPaneId) => Promise<void>;
      /** Fetches Parakeet and switches it on. */
      parakeetDownload: () => Promise<void>;
      /** Deletes Parakeet's files; the switch stays. */
      parakeetRemove: () => Promise<void>;
      parakeetRetry: () => Promise<void>;
      parakeetSetOn: (on: boolean) => Promise<void>;
      /** A phrase starts: main hands Parakeet the names to listen for and loads it. */
      parakeetVocabulary: () => Promise<void>;
      privacyGet: () => Promise<PrivacyState>;
      privacySet: (choice: 'hidden' | 'pause10m' | 'visible') => Promise<PrivacyState>;
      remindersStatus: () => Promise<string>;
      rpcSend: (data: string | Uint8Array) => void;
      sessionsDelete: () => Promise<SessionsState>;
      sessionsExport: () => Promise<{ canceled: true } | { path: string }>;
      sessionsKeep: (session: AssistantSession) => Promise<SessionsState>;
      sessionsSetOn: (on: boolean) => Promise<SessionsState>;
      settingsFileCreate: () => Promise<SettingsFileStatus>;
      settingsFileOpen: () => Promise<{ canceled: true } | { path: string; text: string }>;
      settingsFileSave: (text: string) => Promise<{ canceled: true } | { path: string }>;
      settingsFileStatus: () => Promise<SettingsFileStatus>;
      /** Restart to Update: quits, installs the downloaded version and opens it. */
      updateRestart: () => Promise<void>;
    };
  }
}

const rpcClientProtocol = duplexClientProtocol({
  onFrame: (listener) => {
    window.calendarBridge.onRpcMessage(listener);
  },
  send: (data) => {
    window.calendarBridge.rpcSend(data);
  },
});

class RpcBackend extends Context.Service<
  RpcBackend,
  RpcClient.FromGroup<typeof AppBackendRpcs, RpcClientError>
>()('@calendar/desktop/renderer/backend/RpcBackend') {}

const runtime = ManagedRuntime.make(
  Layer.effect(RpcBackend)(RpcClient.make(AppBackendRpcs)).pipe(
    Layer.provide(rpcClientProtocol),
    Layer.provide(RpcSerialization.layerNdjson),
  ),
);

const rpcClient = await runtime.runPromise(RpcBackend);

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
