import { Temporal } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { type GridRevealEvent, gridRevealReducer, NO_REVEAL } from './gridReveal.ts';

const today = Temporal.PlainDate.from('2026-12-28');
const tomorrow = today.add({ days: 1 });
const EVENING = 19 * 60;

const render = {
  days: [tomorrow],
  draft: undefined,
  invitations: ['dinner'],
  kind: 'drawn',
  zone: 'Europe/Vienna',
} as const;
const drawn = (day: Temporal.PlainDate, draft?: string): GridRevealEvent => ({
  ...render,
  days: [day],
  draft,
});
const show = {
  day: tomorrow,
  invitation: 'dinner',
  kind: 'show',
  minute: EVENING,
  zone: 'Europe/Vienna',
} as const;
const run = (...events: ReadonlyArray<GridRevealEvent>) =>
  events.reduce(gridRevealReducer, NO_REVEAL);

describe('the hour the day grid goes to', () => {
  it('is the one asked for while its day is on screen', () => {
    const shown = run(drawn(today), show, drawn(tomorrow));
    expect(shown.asked).toMatchObject({ day: tomorrow, minute: EVENING });
    const week = [today, tomorrow, tomorrow.add({ days: 1 })];
    expect(gridRevealReducer(shown, { ...render, days: week })).toBe(shown);
  });

  it('is let go of with the day, so another day opens where days open', () => {
    const left = run(show, drawn(tomorrow), drawn(today));
    expect(left.asked).toBeUndefined();
    // Coming back by hand asks for nothing.
    expect(gridRevealReducer(left, drawn(tomorrow)).asked).toBeUndefined();
  });

  it('is asked for again by each Show day', () => {
    const once = run(show, drawn(tomorrow));
    const again = gridRevealReducer(once, show);
    expect(again.asked?.minute).toBe(EVENING);
    expect(again.count).not.toBe(once.count);
    expect(run(show, drawn(tomorrow), drawn(today), show).asked?.minute).toBe(EVENING);
  });

  it('gives way to a draft, new or changed by hand, and stays away once it is saved', () => {
    const drafted = run(show, drawn(tomorrow), drawn(tomorrow, 'dentist|09:00'));
    expect(drafted.asked).toBeUndefined();
    expect(gridRevealReducer(drafted, drawn(tomorrow)).asked).toBeUndefined();
    const moved = run(drawn(tomorrow, 'a|09:00'), show, drawn(tomorrow, 'a|17:00'));
    expect(moved.asked).toBeUndefined();
  });

  it('outlasts the draft of an editor that closes for it', () => {
    // A notification tapped over the editor: its draft goes a moment later.
    const asked = run(drawn(tomorrow, 'a|09:00'), show, drawn(tomorrow, 'a|09:00'));
    expect(gridRevealReducer(asked, drawn(tomorrow)).asked?.minute).toBe(EVENING);
  });

  it('is let go of as the card goes on, by Back or an answer, on the same day too', () => {
    const on = run(show, drawn(tomorrow), { kind: 'dropped' });
    expect(on.asked).toBeUndefined();
    expect(gridRevealReducer(on, { kind: 'dropped' })).toBe(on);
    expect(gridRevealReducer(on, show).count).not.toBe(run(show).count);
  });

  it('is let go of once the invitation leaves the list, answered in its sheet or gone', () => {
    const gone = { ...render, invitations: ['lunch'] };
    expect(run(show, render, gone).asked).toBeUndefined();
    // A notification's, tapped before the list has it, waits for it.
    const early = run(show, { ...render, invitations: [] }, gone);
    expect(early.asked?.minute).toBe(EVENING);
    expect(gridRevealReducer(early, render).asked?.minute).toBe(EVENING);
    expect(run(show, gone, render, gone).asked).toBeUndefined();
  });

  it('is let go of when the time zone changes, as it is another hour there', () => {
    expect(run(show, render, { ...render, zone: 'America/New_York' }).asked).toBeUndefined();
  });

  it('is none for an all-day invitation, also after a timed one', () => {
    expect(run(show, { ...show, minute: undefined }).asked).toBeUndefined();
  });

  it('keeps its state in a render that changes nothing', () => {
    const drafted = run(drawn(today, 'a|09:00'));
    expect(gridRevealReducer(drafted, drawn(today, 'a|09:00'))).toBe(drafted);
    expect(gridRevealReducer(NO_REVEAL, drawn(today))).toBe(NO_REVEAL);
  });
});
