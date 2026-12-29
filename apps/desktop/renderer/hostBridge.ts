import type { AgentPolicy } from '@calendar/agent/policy';
import type { AssistantSession, PhraseRecogniser } from '@calendar/ai';
import type { LessonId } from '@calendar/core';
import { Effect, Fiber, Schema, Stream } from 'effect';
import type { RpcClient } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import type { DesktopRpcs, ModelProviderKind } from '../hostRpcs.ts';
import type { SettingsPaneId } from './settingsPanes.ts';

type Client = RpcClient.FromGroup<typeof DesktopRpcs, RpcClientError>;
const run = <A>(effect: Effect.Effect<A, string | RpcClientError>) => Effect.runPromise(effect);
const send = (effect: Effect.Effect<void, string | RpcClientError>) => {
  Effect.runFork(Effect.ignore(effect));
};
const follow =
  <A>(stream: Stream.Stream<A, RpcClientError>) =>
  (listener: (value: A) => void) => {
    let active = true;
    const fiber = Effect.runFork(
      Stream.runForEach(stream, (value) =>
        Effect.sync(() => {
          if (active) {
            listener(value);
          }
        }),
      ),
    );
    return () => {
      active = false;
      Effect.runFork(Fiber.interrupt(fiber));
    };
  };

/** Preserve the window API for React and the CDP fixtures. Only the transport lives in preload. */
export const makeHostBridge = (client: Client) => ({
  agentsCommandInstall: () => run(client.agentsCommandInstall()),
  agentsCommandRemove: () => run(client.agentsCommandRemove()),
  agentsCreate: (name: string) => run(client.agentsCreate({ name })),
  agentsDecide: (requestId: string, decision: 'approve' | 'deny') =>
    run(client.agentsDecide({ decision, requestId })),
  agentsRemove: (id: string) => run(client.agentsRemove({ id })),
  agentsRotate: (id: string) => run(client.agentsRotate({ id })),
  agentsState: () => run(client.agentsState()),
  agentsUpdate: async (
    id: string,
    changes: { base?: AgentPolicy; name?: string; policy?: AgentPolicy },
  ) => (await run(client.agentsUpdate({ changes, id }))) ?? undefined,
  appleCalendarOpen: (eventId?: string, originalStartUtc?: number) =>
    run(client.appleCalendarOpen({ eventId, originalStartUtc })),
  appleCalendarStatus: () => run(client.appleCalendarStatus()),
  assistantDownload: () => run(client.assistantDownload()),
  assistantGenerate: (prompt: string) => run(client.assistantGenerate({ prompt })),
  assistantRetry: () => run(client.assistantRetry()),
  assistantState: () => run(client.assistantState()),
  authCancel: () => run(client.authCancel()),
  cameraAsk: () => run(client.cameraAsk()),
  cameraReadQr: (imageBase64: string) => run(client.cameraReadQr({ imageBase64 })),
  contactsStatus: () => run(client.contactsStatus()),
  logError: (text: string) => send(client.logError({ text })),
  modelGenerate: (schema: unknown, prompt: string, think: boolean) =>
    Effect.runPromise(
      Effect.flatMap(
        Schema.decodeUnknownEffect(Schema.UndefinedOr(Schema.JsonObject))(schema),
        (json) => client.modelGenerate({ prompt, schema: json, think }),
      ),
    ),
  modelHelperStatus: () => run(client.modelHelperStatus()),
  modelPrepareSpeech: (locale: string, other: string) =>
    run(client.modelPrepareSpeech({ locale, other })),
  modelProviderGet: () => run(client.modelProviderGet()),
  modelProviderSet: (changes: Parameters<Client['modelProviderSet']>[0]) =>
    run(client.modelProviderSet(changes)),
  modelProviderTest: (candidate: { apiKey?: string; baseUrl: string; kind: ModelProviderKind }) =>
    run(client.modelProviderTest(candidate)),
  modelRecognizeText: (imageBase64: string) => run(client.modelRecognizeText({ imageBase64 })),
  modelSpeechAudio: (session: number, pcm: Uint8Array) =>
    send(client.modelSpeechAudio({ pcm, session })),
  modelSpeechCancel: (session: number) => run(client.modelSpeechCancel({ session })),
  modelSpeechCut: (session: number, mark: number) => send(client.modelSpeechCut({ mark, session })),
  modelSpeechFinish: (session: number) => run(client.modelSpeechFinish({ session })),
  modelSpeechLanguages: (locale: string) => run(client.modelSpeechLanguages({ locale })),
  modelSpeechRead: (session: number) => run(client.modelSpeechRead({ session })),
  modelSpeechStart: (locale: string, other: string) =>
    run(client.modelSpeechStart({ locale, other })),
  modelStatus: () => run(client.modelStatus()),
  onAgentsChanged: follow(client.onAgentsChanged()),
  onAssistantModel: follow(client.onAssistantModel()),
  onboardingEnabled: () => run(client.onboardingEnabled()),
  onLessonOpen: follow(client.onLessonOpen()),
  onModelProviderChanged: follow(client.onModelProviderChanged()),
  onNotificationOpen: follow(client.onNotificationOpen()),
  onParakeet: follow(client.onParakeet()),
  onPrivacyCapture: follow(client.onPrivacyCapture()),
  onPrivacyChanged: follow(client.onPrivacyChanged()),
  onSessions: follow(client.onSessions()),
  onSettingsFileChanged: follow(client.onSettingsFileChanged()),
  onSpeechLost: follow(client.onSpeechLost()),
  onSpeechWords: follow(client.onSpeechWords()),
  onSystemColors: follow(client.onSystemColors()),
  onUpdate: follow(client.onUpdate()),
  openLesson: (id: LessonId) => run(client.openLesson({ id })),
  openSettings: (pane?: SettingsPaneId) => run(client.openSettings({ pane })),
  parakeetDownload: () => run(client.parakeetDownload()),
  parakeetListens: (language: string, automatic: string) =>
    run(client.parakeetListens({ automatic, language })),
  parakeetRemove: () => run(client.parakeetRemove()),
  parakeetRetry: () => run(client.parakeetRetry()),
  parakeetSetOn: (on: boolean) => run(client.parakeetSetOn({ on })),
  parakeetSetRecogniser: (recogniser: PhraseRecogniser) =>
    run(client.parakeetSetRecogniser({ recogniser })),
  parakeetVocabulary: () => run(client.parakeetVocabulary()),
  privacyGet: () => run(client.privacyGet()),
  privacySet: (choice: 'hidden' | 'pause10m' | 'visible') => run(client.privacySet({ choice })),
  remindersStatus: () => run(client.remindersStatus()),
  sessionsDelete: () => run(client.sessionsDelete()),
  sessionsExport: () => run(client.sessionsExport()),
  sessionsKeep: async (session: AssistantSession) =>
    run(client.sessionsKeep({ line: JSON.stringify(session) })),
  sessionsSetOn: (on: boolean) => run(client.sessionsSetOn({ on })),
  settingsFileCreate: () => run(client.settingsFileCreate()),
  settingsFileOpen: () => run(client.settingsFileOpen()),
  settingsFileSave: (text: string) => run(client.settingsFileSave({ text })),
  settingsFileStatus: () => run(client.settingsFileStatus()),
  updateRestart: () => run(client.updateRestart()),
});
