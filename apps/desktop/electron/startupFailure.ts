import { app, dialog } from 'electron';
import { startupFailureText } from './startupFailureText.ts';

/**
 * The backend did not start (a database this build refuses, a broken
 * file): nothing the calendar window asks will be answered, so say why
 * and quit rather than leave an empty window.
 */
export const showStartupFailure = async (error: unknown): Promise<void> => {
  const { detail, message } = startupFailureText(error, app.getPath('userData'));
  await dialog.showMessageBox({ buttons: ['Quit'], detail, message, type: 'error' });
  app.quit();
};
