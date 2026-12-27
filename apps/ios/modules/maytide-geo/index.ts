import { requireNativeModule } from 'expo';

interface MaytideGeoNative {
  readonly invoke: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Loaded lazily: `requireNativeModule` throws on a binary built before this
 * module existed (an older dev client), and a static call at import time
 * would take the whole app down with it.
 */
export const loadGeoModule = (): MaytideGeoNative | undefined => {
  try {
    return requireNativeModule<MaytideGeoNative>('MaytideGeo');
  } catch {
    return undefined;
  }
};
