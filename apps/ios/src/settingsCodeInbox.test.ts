import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  deliverSettingsCode,
  offerSettingsCode,
  settingsCodeWaiting,
} from './settingsCodeInbox.ts';

vi.mock('expo-router', () => ({
  unstable_useIsNavigating: () => false,
  useIsFocused: () => true,
}));

const router = { push: () => undefined };

/** The codes a reader was offered, which it takes or leaves. */
const offeredTo = (takes: boolean): ReadonlyArray<string> => {
  const offered: Array<string> = [];
  offerSettingsCode((code) => {
    offered.push(code);
    return takes;
  });
  return offered;
};

describe('offerSettingsCode', () => {
  beforeEach(() => {
    offeredTo(true);
  });

  it('keeps a code its reader has no time for, and offers it again', () => {
    deliverSettingsCode('one', router);
    expect(offeredTo(false)).toEqual(['one']);
    expect(settingsCodeWaiting()).toBe(true);
    expect(offeredTo(true)).toEqual(['one']);
  });

  it('hands a code over once', () => {
    deliverSettingsCode('one', router);
    expect(offeredTo(true)).toEqual(['one']);
    expect(settingsCodeWaiting()).toBe(false);
    expect(offeredTo(true)).toEqual([]);
  });

  it('keeps only the newest of the codes that wait', () => {
    deliverSettingsCode('one', router);
    deliverSettingsCode('two', router);
    expect(offeredTo(true)).toEqual(['two']);
    expect(offeredTo(true)).toEqual([]);
  });
});
