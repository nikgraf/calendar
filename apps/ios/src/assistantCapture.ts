import type { LanguageModel, ModelStatus } from '@calendar/ai';
import type { AssistantDownload } from './assistantDownload.ts';

type Download = Pick<AssistantDownload, 'boot' | 'getState' | 'subscribe'>;

/** Once no check of the file is under way: it ends ready or failed. */
const checked = (download: Download): Promise<void> =>
  new Promise((resolve) => {
    const done = () => download.getState().kind !== 'verifying';
    if (done()) {
      resolve();
      return;
    }
    const off = download.subscribe(() => {
      if (done()) {
        off();
        resolve();
      }
    });
  });

/**
 * Capture on this iPhone: the Assistant's model, ready only where the
 * Assistant is. A share can come before the launch looked for the
 * model's file (a cold launch from the share sheet reads the share on
 * mount, and CalendarScreen boots the download once the app is active),
 * or while a file that landed in the background is checked. Its status
 * waits for both: a file already here is ready then, not offered again.
 * `boot` runs once and every caller waits for that run; a launch that
 * fails leaves the state as it was, which the status then reads.
 */
export const assistantCapture = ({
  download,
  model,
  status,
}: {
  readonly download: Download;
  readonly model: LanguageModel;
  readonly status: () => ModelStatus;
}): LanguageModel => ({
  generateJson: (request) => model.generateJson(request),
  status: async () => {
    await download.boot().catch(() => undefined);
    await checked(download);
    return status();
  },
});
