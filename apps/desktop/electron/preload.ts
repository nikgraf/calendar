import { contextBridge, ipcRenderer } from 'electron';

// The renderer's only door into the main process: a duplex frame channel
// carrying the AppBackend rpc protocol (see packages/core/src/backend.ts).
contextBridge.exposeInMainWorld('calendarBridge', {
  /** The `solunivo` command on PATH (Settings › Agents): 'done', or 'cancelled' at the password dialog. */
  agentsCommandInstall: () => ipcRenderer.invoke('agents:command-install'),
  agentsCommandRemove: () => ipcRenderer.invoke('agents:command-remove'),
  agentsCreate: (name: string) => ipcRenderer.invoke('agents:create', name),
  agentsDecide: (requestId: string, decision: string) =>
    ipcRenderer.invoke('agents:decide', requestId, decision),
  agentsRemove: (id: string) => ipcRenderer.invoke('agents:remove', id),
  agentsRotate: (id: string) => ipcRenderer.invoke('agents:rotate', id),
  agentsState: () => ipcRenderer.invoke('agents:state'),
  agentsUpdate: (id: string, changes: unknown) => ipcRenderer.invoke('agents:update', id, changes),
  /** Brings Calendar.app forward (false under the e2e fixture, which opens nothing). */
  appleCalendarOpen: (eventId?: string, originalStartUtc?: number) =>
    ipcRenderer.invoke('appleCalendar:open', eventId, originalStartUtc),
  appleCalendarStatus: () => ipcRenderer.invoke('appleCalendar:status'),
  /** The Create lesson's or the Assistant's Download button: the person agrees, the download starts. */
  assistantDownload: () => ipcRenderer.invoke('assistant:download'),
  /** One prompt to the Assistant's own model (assistantModel/), its JSON answer back. */
  assistantGenerate: (prompt: string) => ipcRenderer.invoke('assistant:generate', prompt),
  assistantRetry: () => ipcRenderer.invoke('assistant:retry'),
  assistantState: () => ipcRenderer.invoke('assistant:state'),
  /** Stops a Google sign-in waiting on the browser (Accounts › Cancel). */
  authCancel: () => ipcRenderer.invoke('auth:cancel'),
  /** Camera access for reading a settings code: asks macOS once (CALENDAR_CAMERA=off: unavailable). */
  cameraAsk: () => ipcRenderer.invoke('camera:ask'),
  /** The QR codes in one JPEG camera frame, read by the helper's Vision. */
  cameraReadQr: (imageBase64: string) => ipcRenderer.invoke('camera:read-qr', imageBase64),
  contactsStatus: () => ipcRenderer.invoke('contacts:status'),
  logError: (text: string) => ipcRenderer.send('renderer-error', text),
  modelGenerate: (schema: unknown, prompt: string, think: boolean) =>
    ipcRenderer.invoke('model:generate', schema, prompt, think),
  /** The Swift helper's own status: what dictation and text recognition depend on. */
  modelHelperStatus: () => ipcRenderer.invoke('model:helper-status'),
  modelPrepareSpeech: (locale: string, other: string) =>
    ipcRenderer.invoke('model:prepare-speech', locale, other),
  /** The model provider (Settings › AI Model): the view, changes, and a probe of unsaved settings. */
  modelProviderGet: () => ipcRenderer.invoke('model:provider-get'),
  modelProviderSet: (changes: unknown) => ipcRenderer.invoke('model:provider-set', changes),
  modelProviderTest: (candidate: unknown) => ipcRenderer.invoke('model:provider-test', candidate),
  modelRecognizeText: (imageBase64: string) =>
    ipcRenderer.invoke('model:recognize-text', imageBase64),
  /** Drops the phrase being listened to. */
  modelSpeechCancel: (session: number) => ipcRenderer.invoke('model:speech-cancel', session),
  /** The phrase read up to `mark` landed: its audio goes, and the next reading begins after it. */
  modelSpeechCut: (session: number, mark: number) =>
    ipcRenderer.send('model:speech-cut', session, mark),
  /** Reads the phrase so far whole while listening goes on; `mark` is where its audio ended. */
  modelSpeechRead: (session: number) => ipcRenderer.invoke('model:speech-read', session),
  /** Stops listening and reads the phrase whole: its segments, and the phrase as the other language reads it. */
  modelSpeechFinish: (session: number) => ipcRenderer.invoke('model:speech-finish', session),
  /** One block of the microphone (16 kHz mono Int16), in the order it was recorded. */
  modelSpeechAudio: (session: number, pcm: Uint8Array) =>
    ipcRenderer.send('model:speech-audio', session, pcm),
  /** The languages dictation may listen in, and the second language Automatic comes to. */
  modelSpeechLanguages: (locale: string) => ipcRenderer.invoke('model:speech-languages', locale),
  /** Starts a listening: its session, which the other calls and the words name. */
  modelSpeechStart: (locale: string, other: string) =>
    ipcRenderer.invoke('model:speech-start', locale, other),
  modelStatus: () => ipcRenderer.invoke('model:status'),
  onAgentsChanged: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on('agents:changed', wrapped);
    return () => ipcRenderer.off('agents:changed', wrapped);
  },
  /** Whether the first run and the Getting started card show at all (CALENDAR_ONBOARDING=off: never). */
  onboardingEnabled: () => ipcRenderer.invoke('onboarding:enabled'),
  /**
   * Lessons asked for from the settings window (`openLesson`), to open in
   * the calendar: the one waiting at subscription (it may have opened this
   * window), then one per request.
   */
  onLessonOpen: (listener: (id: unknown) => void) => {
    const take = () => {
      void ipcRenderer.invoke('lesson:take').then((id: unknown) => {
        if (id) {
          listener(id);
        }
      });
    };
    ipcRenderer.on('lesson:open', take);
    take();
    return () => ipcRenderer.off('lesson:open', take);
  },
  /** Where the Assistant's model stands: the state now, then every change. */
  onAssistantModel: (listener: (state: unknown) => void) => {
    let changed = false;
    const wrapped = (_event: unknown, state: unknown) => {
      changed = true;
      listener(state);
    };
    ipcRenderer.on('assistant:changed', wrapped);
    void ipcRenderer.invoke('assistant:state').then(
      (state: unknown) => {
        // A change that arrived meanwhile is newer than this reply.
        if (!changed) {
          listener(state);
        }
      },
      () => undefined,
    );
    return () => ipcRenderer.off('assistant:changed', wrapped);
  },
  onModelProviderChanged: (listener: (view: unknown) => void) => {
    const wrapped = (_event: unknown, view: unknown) => listener(view);
    ipcRenderer.on('model:providerChanged', wrapped);
    return () => ipcRenderer.off('model:providerChanged', wrapped);
  },
  /** Where Parakeet stands (parakeetModel.ts): the state now, then every change. */
  onParakeet: (listener: (state: unknown) => void) => {
    let changed = false;
    const wrapped = (_event: unknown, state: unknown) => {
      changed = true;
      listener(state);
    };
    ipcRenderer.on('parakeet:changed', wrapped);
    void ipcRenderer.invoke('parakeet:state').then(
      (state: unknown) => {
        if (!changed) {
          listener(state);
        }
      },
      () => undefined,
    );
    return () => ipcRenderer.off('parakeet:changed', wrapped);
  },
  /** Keep Assistant Sessions (assistantSessions.ts): the state now, then every change. */
  onSessions: (listener: (state: unknown) => void) => {
    let changed = false;
    const wrapped = (_event: unknown, state: unknown) => {
      changed = true;
      listener(state);
    };
    ipcRenderer.on('sessions:changed', wrapped);
    void ipcRenderer.invoke('sessions:state').then(
      (state: unknown) => {
        if (!changed) {
          listener(state);
        }
      },
      () => undefined,
    );
    return () => ipcRenderer.off('sessions:changed', wrapped);
  },
  /**
   * Event reminders clicked in Notification Center: the one waiting at
   * subscription (it may have opened this window), then one per click.
   */
  onNotificationOpen: (listener: (target: unknown) => void) => {
    const take = () => {
      void ipcRenderer.invoke('notifications:take').then((target: unknown) => {
        if (target) {
          listener(target);
        }
      });
    };
    ipcRenderer.on('notifications:open', take);
    take();
    return () => ipcRenderer.off('notifications:open', take);
  },
  /**
   * True while a screen capture runs that leaves the windows out
   * (captureHint.ts): the state at subscription — this window may open
   * mid-capture — then every change.
   */
  onPrivacyCapture: (listener: (capturing: boolean) => void) => {
    const wrapped = (_event: unknown, capturing: boolean) => listener(capturing === true);
    ipcRenderer.on('privacy:capture', wrapped);
    void ipcRenderer.invoke('privacy:capture-state').then(
      (capturing: unknown) => {
        if (capturing === true) {
          listener(true);
        }
      },
      () => undefined,
    );
    return () => ipcRenderer.off('privacy:capture', wrapped);
  },
  onPrivacyChanged: (listener: (state: unknown) => void) => {
    const wrapped = (_event: unknown, state: unknown) => listener(state);
    ipcRenderer.on('privacy:changed', wrapped);
    return () => ipcRenderer.off('privacy:changed', wrapped);
  },
  onRpcMessage: (listener: (data: string | Uint8Array) => void) => {
    const wrapped = (_event: unknown, data: string | Uint8Array) => listener(data);
    ipcRenderer.on('rpc', wrapped);
    return () => ipcRenderer.off('rpc', wrapped);
  },
  /** A phrase lost with the helper that listened to it. */
  onSpeechLost: (listener: (lost: unknown) => void) => {
    const wrapped = (_event: unknown, lost: unknown) => listener(lost);
    ipcRenderer.on('model:speech-lost', wrapped);
    return () => ipcRenderer.off('model:speech-lost', wrapped);
  },
  /** The words of the phrase being listened to, each recogniser's so far, as they change. */
  onSettingsFileChanged: (listener: (status: unknown) => void) => {
    const wrapped = (_event: unknown, status: unknown) => listener(status);
    ipcRenderer.on('settingsFile:changed', wrapped);
    return () => ipcRenderer.off('settingsFile:changed', wrapped);
  },
  onSpeechWords: (listener: (words: unknown) => void) => {
    const wrapped = (_event: unknown, words: unknown) => listener(words);
    ipcRenderer.on('model:speech-words', wrapped);
    return () => ipcRenderer.off('model:speech-words', wrapped);
  },
  /** Where the app's update of itself stands (updater/): the state now, then every change. */
  onUpdate: (listener: (state: unknown) => void) => {
    let changed = false;
    const wrapped = (_event: unknown, state: unknown) => {
      changed = true;
      listener(state);
    };
    ipcRenderer.on('update:changed', wrapped);
    void ipcRenderer.invoke('update:state').then(
      (state: unknown) => {
        if (!changed) {
          listener(state);
        }
      },
      () => undefined,
    );
    return () => ipcRenderer.off('update:changed', wrapped);
  },
  /** Opens a Getting started lesson in the calendar window (Settings › Getting Started › Open). */
  openLesson: (id: string) => ipcRenderer.invoke('lesson:open', id),
  /** Fetches Parakeet and switches it on (Settings › Dictation, the Create lesson). */
  parakeetDownload: () => ipcRenderer.invoke('parakeet:download', 'any'),
  parakeetRemove: () => ipcRenderer.invoke('parakeet:remove'),
  parakeetRetry: () => ipcRenderer.invoke('parakeet:retry'),
  parakeetSetOn: (on: boolean) => ipcRenderer.invoke('parakeet:set-on', on),
  /** The names dictation listens for as a phrase starts. */
  openSettings: (pane?: string) => ipcRenderer.invoke('settings:open', pane),
  /** A phrase starts: main hands Parakeet the names to listen for and loads it. */
  parakeetVocabulary: () => ipcRenderer.invoke('parakeet:vocabulary'),
  privacyGet: () => ipcRenderer.invoke('privacy:get'),
  privacySet: (choice: string) => ipcRenderer.invoke('privacy:set', choice),
  remindersStatus: () => ipcRenderer.invoke('reminders:status'),
  rpcSend: (data: string | Uint8Array) => ipcRenderer.send('rpc', data),
  sessionsDelete: () => ipcRenderer.invoke('sessions:delete'),
  sessionsExport: () => ipcRenderer.invoke('sessions:export'),
  sessionsKeep: (session: unknown) => ipcRenderer.invoke('sessions:keep', session),
  sessionsSetOn: (on: boolean) => ipcRenderer.invoke('sessions:set-on', on),
  settingsFileCreate: () => ipcRenderer.invoke('settingsFile:create'),
  settingsFileOpen: () => ipcRenderer.invoke('settingsFile:open'),
  settingsFileSave: (text: string) => ipcRenderer.invoke('settingsFile:save', text),
  settingsFileStatus: () => ipcRenderer.invoke('settingsFile:status'),
  /** Restart to Update: quits, installs the downloaded version and opens it. */
  updateRestart: () => ipcRenderer.invoke('update:restart'),
});

// This document is a new rpc client: sent before any of its rpc frames, so
// main ends a reloaded page's old client first (electron/rpcClientPages.ts).
ipcRenderer.send('rpc:document');
