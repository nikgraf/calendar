import { AgentPolicy } from '@calendar/agent/policy';
import { AppBackendRpcs, LessonId, NotificationTarget } from '@calendar/core';
import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';

const text = Schema.String;
const flag = Schema.Boolean;
const number = Schema.Finite;
const optionalText = Schema.optionalKey(text);
const path = Schema.Struct({ path: text });
const canceled = Schema.Struct({ canceled: Schema.Literal(true) });
const saveResult = Schema.Union([canceled, path]);
const session = { session: Schema.Int };
const locale = { locale: text, other: text };
const source = Schema.Literals(['accurate', 'quick']);
export const generated = Schema.Struct({ json: text });
export const reading = Schema.Struct({
  mark: Schema.optionalKey(number),
  other: optionalText,
  parakeet: Schema.optionalKey(Schema.Struct({ text })),
  segments: Schema.Array(
    Schema.Struct({ alternatives: Schema.optional(Schema.Array(text)), text }),
  ),
});

export const PrivacyState = Schema.Struct({
  mode: Schema.Literals(['hidden', 'visible']),
  visibleUntil: Schema.optionalKey(number),
});
export const SettingsFileStatus = Schema.Struct({
  error: optionalText,
  exists: flag,
  lastAppliedAt: Schema.optionalKey(number),
  path: text,
});
export const SessionsState = Schema.Struct({ count: number, on: flag });
/** CSS colors: the accent chosen in System Settings, and the focus ring AppKit draws with it in each appearance. */
export const SystemColors = Schema.Struct({
  accent: text,
  focusRing: Schema.Struct({ dark: text, light: text }),
});
/** Which model the Assistant asks: its own, or a server (electron/modelProvider.ts). */
export const ModelProviderKind = Schema.Literals(['ollama', 'openai', 'own']);
export const ModelProviderView = Schema.Struct({
  baseUrl: text,
  hasApiKey: flag,
  kind: ModelProviderKind,
  model: text,
});
export const EndpointProbe = Schema.Struct({
  error: Schema.optional(text),
  models: Schema.Array(text),
  reachable: flag,
  unauthorized: Schema.optional(flag),
});
export const prepared = Schema.Struct({
  denied: Schema.optionalKey(flag),
  prepared: Schema.optionalKey(flag),
});
export const recognized = Schema.Struct({ text });
export const languages = Schema.Struct({ automatic: optionalText, available: Schema.Array(text) });
export const ProviderStatusReply = Schema.Struct({
  detail: optionalText,
  endpoint: optionalText,
  model: optionalText,
  provider: ModelProviderKind,
  status: Schema.Literals(['ready', 'unavailable']),
});

const kind = <K extends string>(value: K) => Schema.Struct({ kind: Schema.Literal(value) });
const waiting = { for: Schema.Literals(['network', 'wifi']), kind: Schema.Literal('waiting') };
const failed = Schema.Struct({ kind: Schema.Literal('failed'), message: text });
const assistant = Schema.Union([
  kind('declined'),
  Schema.Struct({ kind: Schema.Literal('downloading'), received: number, total: number }),
  failed,
  Schema.Struct({ kind: Schema.Literal('ready'), path: text }),
  Schema.Struct({
    kind: Schema.Literal('unasked'),
    update: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal('unsupported'),
    reason: Schema.Literals(['fixture', 'memory', 'module', 'off', 'runtime', 'simulator']),
  }),
  kind('verifying'),
  Schema.Struct({ ...waiting, received: number, total: number }),
]);
const recogniser = Schema.Literals(['cohere', 'parakeet']);
const parakeet = Schema.Struct({
  files: Schema.Union([
    kind('absent'),
    Schema.Struct({ kind: Schema.Literal('downloading'), progress: number }),
    failed,
    Schema.Struct({ bytes: number, kind: Schema.Literal('ready') }),
    Schema.Struct({
      kind: Schema.Literal('unsupported'),
      reason: Schema.Literals(['module', 'off']),
    }),
    Schema.Struct({ ...waiting, progress: number }),
  ]),
  on: flag,
  recogniser: Schema.optionalKey(recogniser),
});
const update = Schema.Union([
  kind('checking'),
  kind('downloading'),
  kind('idle'),
  Schema.Struct({
    kind: Schema.Literal('off'),
    reason: Schema.Literals(['notInApplications', 'notPackaged', 'notSigned']),
  }),
  Schema.Struct({ kind: Schema.Literal('ready'), version: text }),
]);

const agent = Schema.Struct({
  createdAt: number,
  id: text,
  lastUsedAt: Schema.optionalKey(number),
  name: text,
  policy: AgentPolicy,
});
const request = Schema.Struct({
  agentId: text,
  agentName: text,
  createdAt: number,
  decidedAt: Schema.optionalKey(number),
  error: Schema.optionalKey(Schema.Struct({ code: text, message: text })),
  finishedAt: Schema.optionalKey(number),
  id: text,
  status: Schema.Literals([
    'approved',
    'blocked',
    'denied',
    'done',
    'expired',
    'failed',
    'pending',
  ]),
  summary: Schema.Struct({ lines: Schema.Array(text), title: text }),
  tool: text,
});
const agents = Schema.Struct({
  activity: Schema.Array(request),
  agents: Schema.Array(agent),
  command: Schema.Struct({ args: Schema.Array(text), command: text, name: text }),
  commandLink: Schema.Union([
    kind('notOffered'),
    Schema.Struct({
      kind: Schema.Literals(['absent', 'installed', 'taken', 'translocated']),
      path: text,
    }),
    Schema.Struct({ kind: Schema.Literal('otherCopy'), path: text, target: text }),
    Schema.Struct({ kind: Schema.Literal('unreadable'), path: text, reason: text }),
  ]),
  error: optionalText,
  listening: flag,
  pending: Schema.Array(request),
  socketPath: text,
});
const commandResult = Schema.Literals(['cancelled', 'done']);

const error = Schema.String;

/** Only the Mac serves these calls. Each subscription is scoped to the requesting page. */
export const HostRpcs = RpcGroup.make(
  Rpc.make('agentsCommandInstall', { error, success: commandResult }),
  Rpc.make('agentsCommandRemove', { error, success: commandResult }),
  Rpc.make('agentsCreate', {
    error,
    payload: { name: text },
    success: Schema.Struct({ agent, token: text }),
  }),
  Rpc.make('agentsDecide', {
    error,
    payload: { decision: Schema.Literals(['approve', 'deny']), requestId: text },
    success: Schema.NullOr(request),
  }),
  Rpc.make('agentsRemove', { error, payload: { id: text } }),
  Rpc.make('agentsRotate', {
    error,
    payload: { id: text },
    success: Schema.NullOr(Schema.Struct({ token: text })),
  }),
  Rpc.make('agentsState', { error, success: agents }),
  Rpc.make('agentsUpdate', {
    error,
    payload: {
      /** `base`: the copy `policy` was edited from, so only that edit is saved. */
      changes: Schema.Struct({
        base: Schema.optionalKey(AgentPolicy),
        name: optionalText,
        policy: Schema.optionalKey(AgentPolicy),
      }),
      id: text,
    },
    success: Schema.NullOr(agent),
  }),
  Rpc.make('appleCalendarOpen', {
    error,
    payload: { eventId: Schema.optional(text), originalStartUtc: Schema.optional(number) },
    success: flag,
  }),
  Rpc.make('appleCalendarStatus', { error, success: text }),
  Rpc.make('assistantDownload', { error }),
  Rpc.make('assistantGenerate', { error, payload: { prompt: text }, success: generated }),
  Rpc.make('assistantRetry', { error }),
  Rpc.make('assistantState', { error, success: assistant }),
  Rpc.make('authCancel', { error }),
  Rpc.make('cameraAsk', { error, success: Schema.Literals(['denied', 'granted', 'unavailable']) }),
  Rpc.make('cameraReadQr', {
    error,
    payload: { imageBase64: text },
    success: Schema.Struct({ codes: Schema.Array(text), error: optionalText }),
  }),
  Rpc.make('contactsStatus', { error, success: text }),
  Rpc.make('logError', { error, payload: { text } }),
  // Asks the chosen server. No schema is a question whose prompt spells
  // the answer out (Ask, capture); `think`: it may reason first (find a time).
  Rpc.make('modelGenerate', {
    error,
    payload: { prompt: text, schema: Schema.optional(Schema.JsonObject), think: flag },
    success: generated,
  }),
  Rpc.make('modelHelperStatus', { error, success: Schema.Struct({ helper: flag }) }),
  Rpc.make('modelPrepareSpeech', { error, payload: locale, success: prepared }),
  Rpc.make('modelProviderGet', { error, success: ModelProviderView }),
  Rpc.make('modelProviderSet', {
    error,
    payload: {
      apiKey: Schema.optionalKey(Schema.NullOr(text)),
      baseUrl: optionalText,
      kind: Schema.optionalKey(ModelProviderKind),
      model: optionalText,
    },
    success: ModelProviderView,
  }),
  Rpc.make('modelProviderTest', {
    error,
    payload: { apiKey: optionalText, baseUrl: text, kind: ModelProviderKind },
    success: EndpointProbe,
  }),
  Rpc.make('modelRecognizeText', { error, payload: { imageBase64: text }, success: recognized }),
  Rpc.make('modelSpeechAudio', {
    error,
    payload: { ...session, pcm: Schema.Uint8ArrayFromBase64 },
  }),
  Rpc.make('modelSpeechCancel', { error, payload: session }),
  Rpc.make('modelSpeechCut', { error, payload: { ...session, mark: Schema.Int } }),
  Rpc.make('modelSpeechFinish', { error, payload: session, success: reading }),
  Rpc.make('modelSpeechLanguages', { error, payload: { locale: text }, success: languages }),
  Rpc.make('modelSpeechRead', { error, payload: session, success: reading }),
  Rpc.make('modelSpeechStart', {
    error,
    payload: locale,
    success: Schema.Struct({ ...session, sources: Schema.Array(source) }),
  }),
  Rpc.make('modelStatus', { error, success: ProviderStatusReply }),
  Rpc.make('onAgentsChanged', { stream: true, success: flag }),
  Rpc.make('onAssistantModel', { stream: true, success: assistant }),
  Rpc.make('onboardingEnabled', { error, success: flag }),
  Rpc.make('onLessonOpen', { stream: true, success: LessonId }),
  Rpc.make('onModelProviderChanged', { stream: true, success: ModelProviderView }),
  Rpc.make('onNotificationOpen', { stream: true, success: NotificationTarget }),
  Rpc.make('onParakeet', { stream: true, success: parakeet }),
  Rpc.make('onPrivacyCapture', { stream: true, success: flag }),
  Rpc.make('onPrivacyChanged', { stream: true, success: PrivacyState }),
  Rpc.make('onSessions', { stream: true, success: SessionsState }),
  Rpc.make('onSettingsFileChanged', { stream: true, success: SettingsFileStatus }),
  Rpc.make('onSpeechLost', { stream: true, success: Schema.Struct(session) }),
  Rpc.make('onSpeechWords', { stream: true, success: Schema.Struct({ ...session, source, text }) }),
  Rpc.make('onSystemColors', { stream: true, success: SystemColors }),
  Rpc.make('onUpdate', { stream: true, success: update }),
  Rpc.make('openLesson', { error, payload: { id: LessonId } }),
  Rpc.make('openSettings', { error, payload: { pane: Schema.optional(text) } }),
  Rpc.make('parakeetDownload', { error }),
  Rpc.make('parakeetListens', { error, payload: { automatic: text, language: text } }),
  Rpc.make('parakeetRemove', { error }),
  Rpc.make('parakeetRetry', { error }),
  Rpc.make('parakeetSetOn', { error, payload: { on: flag } }),
  Rpc.make('parakeetSetRecogniser', { error, payload: { recogniser } }),
  Rpc.make('parakeetVocabulary', { error }),
  Rpc.make('privacyGet', { error, success: PrivacyState }),
  Rpc.make('privacySet', {
    error,
    payload: { choice: Schema.Literals(['hidden', 'pause10m', 'visible']) },
    success: PrivacyState,
  }),
  Rpc.make('remindersStatus', { error, success: text }),
  Rpc.make('sessionsDelete', { error, success: SessionsState }),
  Rpc.make('sessionsExport', { error, success: saveResult }),
  // The log's versioned parser validates the record before it is kept.
  Rpc.make('sessionsKeep', { error, payload: { line: text }, success: SessionsState }),
  Rpc.make('sessionsSetOn', { error, payload: { on: flag }, success: SessionsState }),
  Rpc.make('settingsFileCreate', { error, success: SettingsFileStatus }),
  Rpc.make('settingsFileOpen', {
    error,
    success: Schema.Union([canceled, Schema.Struct({ path: text, text })]),
  }),
  Rpc.make('settingsFileSave', { error, payload: { text }, success: saveResult }),
  Rpc.make('settingsFileStatus', { error, success: SettingsFileStatus }),
  Rpc.make('updateRestart', { error }),
);
export const DesktopRpcs = AppBackendRpcs.merge(HostRpcs);
export type HostHandlers = {
  [R in RpcGroup.Rpcs<typeof HostRpcs> as R['_tag']]: Rpc.ToHandlerFn<R, never>;
};
export type ProviderStatusReply = typeof ProviderStatusReply.Type;
export type PrivacyState = typeof PrivacyState.Type;
export type SettingsFileStatus = typeof SettingsFileStatus.Type;
export type SessionsState = typeof SessionsState.Type;
export type SystemColors = typeof SystemColors.Type;
export type ModelProviderKind = typeof ModelProviderKind.Type;
export type ModelProviderView = typeof ModelProviderView.Type;
export type EndpointProbe = typeof EndpointProbe.Type;
