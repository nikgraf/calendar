import { requireNativeModule } from 'expo';

interface SolunivoAppleCalendarNative {
  readonly addListener: (
    event: 'calendarChanged',
    listener: () => void,
  ) => { readonly remove: () => void };
  readonly invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  /**
   * Apple's own view of one event, where an invitation is answered. `startUtc`
   * picks an occurrence of a series. Absent on a binary built before it.
   */
  readonly showEvent?: (
    eventId: string,
    startUtc: number | null,
  ) => Promise<'deleted' | 'done' | 'missing' | 'responded'>;
}

/**
 * Loaded lazily: `requireNativeModule` throws on a binary built before this
 * module existed (an older dev client), and a static call at import time
 * would take the whole app down with it.
 */
export const loadAppleCalendarModule = (): SolunivoAppleCalendarNative | undefined => {
  try {
    return requireNativeModule<SolunivoAppleCalendarNative>('SolunivoAppleCalendar');
  } catch {
    return undefined;
  }
};
