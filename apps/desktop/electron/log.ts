import { failureText } from '@calendar/core';
import { Cause, Logger, type LogLevel, References } from 'effect';
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Minimal persistent log for the main process: console.warn/error, the
 * warnings and errors of Effect code (`fileLoggerLayer`) and fatal process
 * events go into userData/logs/main.log, rotated once past ~1 MB. Gives
 * failed syncs and crashes a paper trail without a logging framework.
 */

const MAX_BYTES = 1024 * 1024;

let logPath: string | null = null;

const appendLog = (scope: string, parts: ReadonlyArray<unknown>): void => {
  if (!logPath) {
    return;
  }
  try {
    if (existsSync(logPath) && statSync(logPath).size > MAX_BYTES) {
      renameSync(logPath, `${logPath}.old`);
    }
    const text = parts
      .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
      .join(' ');
    appendFileSync(logPath, `${new Date().toISOString()} ${scope} ${text}\n`);
  } catch {
    // Logging must never take the app down.
  }
};

export const logRendererError = (text: string): void => {
  appendLog('[renderer]', [text]);
};

/** The file's scope for what Effect code logs; quieter levels stay out of the file. */
const FILE_SCOPES: Partial<Record<LogLevel.LogLevel, string>> = {
  Error: '[error]',
  Fatal: '[fatal]',
  Warn: '[warn]',
};

/**
 * One logged message as the file's parts, each as text: what was passed
 * (an Error by its name and message, where JSON would write `{}`), the
 * cause's trace when the log carries one, and the fiber's annotations.
 */
export const logParts = (
  message: unknown,
  cause: Cause.Cause<unknown>,
  annotations: Readonly<Record<string, unknown>>,
): ReadonlyArray<string> =>
  [
    ...(Array.isArray(message) ? (message as ReadonlyArray<unknown>) : [message]),
    ...(cause.reasons.length > 0 ? [Cause.pretty(cause)] : []),
    ...(Object.keys(annotations).length > 0 ? [annotations] : []),
  ].map(failureText);

/**
 * Effect's warnings and errors, into the log file. Effect's own logger
 * prints every level with `console.log`, which the file does not take: a
 * runtime without this layer leaves a failed sync no line in it. It adds
 * to the loggers that are there, so the console still shows every level.
 */
export const fileLoggerLayer = Logger.layer(
  [
    Logger.make<unknown, void>(({ cause, fiber, logLevel, message }) => {
      const scope = FILE_SCOPES[logLevel];
      if (scope !== undefined) {
        appendLog(scope, logParts(message, cause, fiber.getRef(References.CurrentLogAnnotations)));
      }
    }),
  ],
  { mergeWithExisting: true },
);

export const initFileLogging = (userDataDir: string): void => {
  const logDir = join(userDataDir, 'logs');
  try {
    mkdirSync(logDir, { recursive: true });
  } catch {
    return;
  }
  logPath = join(logDir, 'main.log');

  for (const level of ['warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...parts: Array<unknown>) => {
      appendLog(`[${level}]`, parts);
      original(...parts);
    };
  }
  process.on('uncaughtException', (error) => {
    appendLog('[fatal]', [String(error), error.stack ?? '']);
    // Node's contract: the process is in an undefined state after this.
    // Exit (non-zero, after the log line landed) rather than limp on;
    // macOS relaunches nothing, the user reopens the app.
    setTimeout(() => process.exit(1), 50);
  });
  process.on('unhandledRejection', (reason) => {
    appendLog('[rejection]', [failureText(reason)]);
  });
};
