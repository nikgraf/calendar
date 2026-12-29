import { app, session, shell } from 'electron';
import { startAgentHost } from './agent/agentHost.ts';
import { startBackendHost } from './backendHost.ts';
import { startSettingsFile } from './settingsFile.ts';
import { initFileLogging, logRendererError } from './log.ts';
import { installApplicationMenu } from './menu.ts';
import type { HostHandlers } from '../hostRpcs.ts';
import { Deferred, Effect } from 'effect';
import { changes } from './host.ts';
import { getPrivacyState, setPrivacyChoice, subscribePrivacy, initPrivacy } from './privacy.ts';
import { startCaptureHint } from './captureHint.ts';
import { showStartupFailure } from './startupFailure.ts';
import { registerAssistantSessions } from './assistantSessions.ts';
import { registerAssistantModel } from './assistantModel/index.ts';
import { commonBackendHandlers } from '@calendar/sync';
import { registerParakeetModel } from './parakeetModel.ts';
import { registerModelHelper } from './modelHelper.ts';
import { initModelProvider } from './modelProvider.ts';
import { registerNotificationIpc } from './notifications.ts';
import { registerCameraIpc } from './cameraIpc.ts';
import { registerOnboardingIpc } from './onboardingIpc.ts';
import { registerAppleCalendarIpc } from './appleCalendarIpc.ts';
import { registerContactsIpc } from './contactsIpc.ts';
import { registerRemindersIpc } from './remindersIpc.ts';
import { registerSystemColors } from './systemColors.ts';
import { registerUpdater } from './updater/index.ts';
import {
  createMainWindow,
  hasMainWindow,
  isOwnPage,
  registerSettingsIpc,
  rendererUrl,
  showMainWindow,
} from './windows.ts';
import { cancelGoogleSignIn } from './auth/loopbackFlow.ts';

/**
 * The renderer loads nothing remote: scripts and styles are its own
 * bundle (Tailwind emits a stylesheet; React sets inline style
 * attributes, hence 'unsafe-inline' for styles only), images are account
 * avatars from Google, and every request goes over the preload IPC. The
 * dictation worklet is a file of the bundle (public/): a blob: worklet
 * is blocked by script-src 'self', so dictation worked only from source.
 * Not applied against the vite dev server, whose HMR needs inline scripts
 * and a websocket. It does reach the file:// page (flows.e2e.ts checks).
 */
const RENDERER_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
/** A renderer error report is one message, not a log dump. */
const MAX_RENDERER_ERROR_CHARS = 8000;

// E2E hook: an isolated profile keeps test runs away from the real data.
if (process.env.CALENDAR_USERDATA) {
  app.setPath('userData', process.env.CALENDAR_USERDATA);
}

/**
 * One instance per profile. Two would run two sync engines on one
 * database and fight over the agent socket. The lock lives in userData,
 * so it must be taken after the override above — an e2e run on its temp
 * profile never collides with a developer's running app.
 */
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) {
  app.quit();
}

/**
 * `--background`: started on an agent's behalf (the CLI relay found no
 * running app). Everything starts except the window; the Dock icon, a
 * notification or an approval request opens one.
 */
const startInBackground = process.argv.includes('--background');

// A second launch hands over to this instance: show the window, unless
// that launch was itself a background start.
app.on('second-instance', (_event, argv) => {
  if (!argv.includes('--background')) {
    showMainWindow();
  }
});

initFileLogging(app.getPath('userData'));
initPrivacy(app.getPath('userData'));
initModelProvider(app.getPath('userData'));

/**
 * Every web contents this app creates stays on its own page: a
 * renderer-initiated navigation would hand remote content the whole
 * preload bridge, rpc included. Links open in the system browser — any
 * https host, since meeting links live on arbitrary domains — and never
 * as in-app windows.
 */
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (!isOwnPage(url)) {
      event.preventDefault();
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
});

/**
 * A window that holds its close for a save (`ReminderTimeInput`) cancels
 * the quit that asked for it, and closes a moment later: the quit goes on
 * then. A window opened in between means the app is in use again.
 */
let quitAsked = false;
app.on('before-quit', () => {
  quitAsked = true;
});
app.on('browser-window-created', () => {
  quitAsked = false;
});

app.on('window-all-closed', () => {
  if (quitAsked || process.platform !== 'darwin') {
    app.quit();
  }
});

// Electron emits 'ready' only after the main module finishes evaluating, so
// top-level-awaiting whenReady() deadlocks the app. Promise chain required.
// eslint-disable-next-line unicorn/prefer-top-level-await
void app.whenReady().then(() => {
  if (!isPrimaryInstance) {
    return;
  }
  if (!rendererUrl) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [RENDERER_CSP],
        },
      });
    });
  }
  // The host controls use the same runtime they are served on. Install them
  // synchronously before opening a window, without waiting for the first sync.
  const controls = Deferred.makeUnsafe<HostHandlers>();
  const host = startBackendHost(Deferred.await(controls));
  host.ready.catch(showStartupFailure);
  const profile = app.getPath('userData');
  Deferred.doneUnsafe(
    controls,
    Effect.succeed<HostHandlers>({
      ...startSettingsFile(host),
      ...startAgentHost(host),
      ...registerModelHelper(),
      ...registerAssistantModel(profile),
      ...registerAssistantSessions(profile),
      ...registerParakeetModel(
        profile,
        () => host.run(commonBackendHandlers.dictationVocabulary()),
        // The Mac's own first language, for the model offered while dictation
        // listens in Automatic. `getLocale` is the app's, which falls
        // back to English for a language Chromium has no strings in (Maltese).
        () => app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
      ),
      ...registerRemindersIpc(),
      ...registerContactsIpc(),
      ...registerAppleCalendarIpc(),
      ...registerSettingsIpc(),
      ...registerNotificationIpc(),
      ...registerOnboardingIpc(),
      ...registerCameraIpc(),
      ...startCaptureHint(profile),
      ...registerUpdater(),
      ...registerSystemColors(),
      authCancel: () => Effect.sync(cancelGoogleSignIn),
      logError: ({ text }) =>
        Effect.sync(() => logRendererError(text.slice(0, MAX_RENDERER_ERROR_CHARS))),
      onPrivacyChanged: () => changes(subscribePrivacy, getPrivacyState),
      privacyGet: () => Effect.sync(getPrivacyState),
      privacySet: ({ choice }) => Effect.sync(() => setPrivacyChoice(choice)),
    }),
  );
  installApplicationMenu();
  if (!startInBackground) {
    createMainWindow();
  }

  // A Dock click brings the calendar back, also when only the settings
  // window is open.
  app.on('activate', () => {
    if (!hasMainWindow()) {
      createMainWindow();
    }
  });
});
