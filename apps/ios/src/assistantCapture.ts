import type { LanguageModel, ModelStatus } from '@calendar/ai';

/**
 * Capture on this iPhone: the Assistant's model, ready only where the
 * Assistant is. A share can come before the launch looked for the
 * model's file (a cold launch from the share sheet reads the share on
 * mount, and CalendarScreen boots the download once the app is active),
 * so its status boots the download first: a file already here is ready
 * then, not offered again. `boot` runs once; a verified file is ready
 * before its first await.
 */
export const assistantCapture = ({
  boot,
  model,
  status,
}: {
  readonly boot: () => Promise<void>;
  readonly model: LanguageModel;
  readonly status: () => ModelStatus;
}): LanguageModel => ({
  generateJson: (request) => model.generateJson(request),
  status: async () => {
    await boot();
    return status();
  },
});
