import { type BirthdayPeople, BirthdaylessContact } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import {
  type BirthdayPaneSelection,
  listedBirthdayLead,
  type OpenBirthdayRow,
  settledBirthdaySelection,
  stepBirthdayRows,
} from './birthdayReminderRows.ts';

const at = (leadDays: number, time = '09:00') => ({ leadDays, time });
const list = [at(0), at(7, '18:30')];
const open = (leadDays: number, custom = false): OpenBirthdayRow => ({ custom, leadDays });

describe('stepBirthdayRows', () => {
  it('a tap opens a row, and closes the open one', () => {
    expect(stepBirthdayRows(null, list, { kind: 'tapped', leadDays: 7 })).toEqual({
      open: open(7),
    });
    expect(stepBirthdayRows(open(7), list, { kind: 'tapped', leadDays: 7 })).toEqual({
      open: null,
    });
    expect(stepBirthdayRows(open(7, true), list, { kind: 'tapped', leadDays: 0 })).toEqual({
      open: open(0),
    });
  });

  it('a chip or the stepper moves the row with its time, and the row stays open', () => {
    expect(
      stepBirthdayRows(open(7), list, { custom: false, from: 7, kind: 'moved', to: 14 }),
    ).toEqual({ open: open(14), save: [at(0), at(14, '18:30')] });
    expect(
      stepBirthdayRows(open(7, true), list, { custom: true, from: 7, kind: 'moved', to: 8 }),
    ).toEqual({ open: open(8, true), save: [at(0), at(8, '18:30')] });
  });

  it('the chip of the lead a row has saves nothing, and only leaves the stepper', () => {
    const step = stepBirthdayRows(open(7, true), list, {
      custom: false,
      from: 7,
      kind: 'moved',
      to: 7,
    });
    expect(step).toEqual({ open: open(7) });
    expect('save' in step).toBe(false);
  });

  it('a lead another row holds is not taken from it', () => {
    const step = stepBirthdayRows(open(7), list, { custom: false, from: 7, kind: 'moved', to: 0 });
    expect(step).toEqual({ open: open(7) });
  });

  it('deleting a row closes it, and leaves another row open', () => {
    expect(stepBirthdayRows(open(7), list, { kind: 'removed', leadDays: 7 })).toEqual({
      open: null,
      save: [at(0)],
    });
    expect(stepBirthdayRows(open(7, true), list, { kind: 'removed', leadDays: 0 })).toEqual({
      open: open(7, true),
      save: [at(7, '18:30')],
    });
  });

  it('a new reminder takes the first named lead not taken, and opens', () => {
    expect(stepBirthdayRows(open(7), list, { kind: 'added' })).toEqual({
      open: open(1),
      save: [at(0), at(1), at(7, '18:30')],
    });
  });

  it('Custom shows the stepper of the open row', () => {
    expect(stepBirthdayRows(open(7), list, { kind: 'custom' })).toEqual({ open: open(7, true) });
    expect(stepBirthdayRows(null, list, { kind: 'custom' })).toEqual({ open: null });
  });
});

describe('listedBirthdayLead', () => {
  it('keeps an editor on a row that is still there, and closes one whose row is gone', () => {
    const row = open(7, true);
    expect(listedBirthdayLead(row, list)).toBe(row);
    expect(listedBirthdayLead(row, [at(0)])).toBeNull();
    expect(listedBirthdayLead(null, list)).toBeNull();
  });
});

const people = (ids: ReadonlyArray<string>): BirthdayPeople => ({
  birthdays: [],
  without: ids.map((id) =>
    BirthdaylessContact.make({ displayName: `Contact ${id}`, id, sources: [] }),
  ),
});

describe('settledBirthdaySelection', () => {
  const without: BirthdayPaneSelection<string> = { id: 'c1', kind: 'without' };

  it('goes back to everyone once the contact is no longer among those without a birthday', () => {
    expect(settledBirthdaySelection(without, people(['c2']))).toEqual({ kind: 'everyone' });
  });

  it('is the same selection while the contact is there, or the contacts are still being read', () => {
    expect(settledBirthdaySelection(without, people(['c1', 'c2']))).toBe(without);
    expect(settledBirthdaySelection(without, null)).toBe(without);
    const person: BirthdayPaneSelection<string> = { kind: 'person', person: 'Pat' };
    expect(settledBirthdaySelection(person, people([]))).toBe(person);
  });
});
