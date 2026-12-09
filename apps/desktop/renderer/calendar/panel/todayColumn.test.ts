import { describe, expect, it } from 'vite-plus/test';
import { type TodayColumnInputs, todayScope, todayShown } from './todayColumn.ts';

const at = (inputs: Partial<TodayColumnInputs>): TodayColumnInputs => ({
  atRest: null,
  beside: null,
  panelOpen: false,
  roomForBoth: false,
  roomForToday: false,
  ...inputs,
});

describe('todayShown', () => {
  it('follows the window until the button is pressed, at rest', () => {
    expect(todayShown(at({ roomForToday: true }))).toBe(true);
    expect(todayShown(at({ roomForToday: false }))).toBe(false);
    expect(todayShown(at({ atRest: true, roomForToday: false }))).toBe(true);
    expect(todayShown(at({ atRest: false, roomForToday: true }))).toBe(false);
  });

  it('stays beside an open panel where there is room for both, as the button left it', () => {
    const roomy = { panelOpen: true, roomForBoth: true, roomForToday: true };
    expect(todayShown(at(roomy))).toBe(true);
    expect(todayShown(at({ ...roomy, atRest: false }))).toBe(false);
    expect(todayScope(at(roomy))).toBe('atRest');
  });

  it('steps aside for an open panel on a narrow window, even when shown at rest, until asked back', () => {
    const narrow = { atRest: true, panelOpen: true, roomForToday: true };
    expect(todayShown(at(narrow))).toBe(false);
    expect(todayScope(at(narrow))).toBe('beside');
    expect(todayShown(at({ ...narrow, beside: true }))).toBe(true);
    expect(todayShown(at({ ...narrow, beside: false }))).toBe(false);
  });

  it('goes back to its word at rest once the panel closes', () => {
    expect(todayShown(at({ atRest: false, beside: true }))).toBe(false);
    expect(todayScope(at({ beside: true }))).toBe('atRest');
  });
});
