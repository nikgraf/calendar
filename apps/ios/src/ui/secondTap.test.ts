import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';

vi.mock('@calendar/app-state', () => ({ NEXT_ANSWER_MS: 500 }));

const { createSecondTap } = await import('./secondTap.ts');

const at = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

it('knows the second tap of a double tap by its place and time', () => {
  const taps = createSecondTap();
  expect(taps.isSecond(at(28, 200))).toBe(false);
  taps.acted(at(28, 200));
  vi.advanceTimersByTime(499);
  expect(taps.isSecond(at(33, 196))).toBe(true);
  vi.advanceTimersByTime(1);
  expect(taps.isSecond(at(28, 200))).toBe(false);
});

it('lets the next row be tapped at once', () => {
  const taps = createSecondTap();
  taps.acted(at(28, 200));
  expect(taps.isSecond(at(28, 246))).toBe(false);
  expect(taps.isSecond(at(28, 222))).toBe(false);
});

it('takes a press without a place, as VoiceOver may make one', () => {
  const taps = createSecondTap();
  taps.acted(at(Number.NaN, Number.NaN));
  expect(taps.isSecond(at(28, 200))).toBe(false);
  taps.acted(at(28, 200));
  expect(taps.isSecond(at(Number.NaN, Number.NaN))).toBe(false);
});
