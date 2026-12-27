import { requireNativeModule } from 'expo';

interface MaytideRemindersNative {
  readonly addListener: (
    event: 'remindersChanged',
    listener: () => void,
  ) => { readonly remove: () => void };
  readonly invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Loaded lazily: `requireNativeModule` throws on a binary built before this
 * module existed (an older dev client), and a static call at import time
 * would take the whole app down with it.
 */
export const loadRemindersModule = (): MaytideRemindersNative | undefined => {
  try {
    return requireNativeModule<MaytideRemindersNative>('MaytideReminders');
  } catch {
    return undefined;
  }
};
