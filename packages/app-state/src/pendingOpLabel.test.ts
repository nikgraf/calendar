import { describe, expect, it } from 'vite-plus/test';
import { accountBadge, pendingOpLabel, unsyncedLabel } from './pendingOpLabel.ts';

const op = {
  attempts: 0,
  calendarId: 'list-1',
  eventId: 'N3oyb0ljT3l3VjRqYk1vMw',
  kind: 'completeTask' as const,
};

describe('pendingOpLabel', () => {
  it('names the subject by its title, the id only when there is none', () => {
    expect(pendingOpLabel({ ...op, title: 'Pay rent' }).text).toBe('Task · Pay rent');
    expect(pendingOpLabel(op).text).toBe('Task · N3oyb0ljT3l3VjRqYk1vMw');
    // A color change is about its calendar: by name, else by its id.
    const color = { ...op, calendarId: 'cal-1', kind: 'calendarColor' as const };
    expect(pendingOpLabel({ ...color, title: 'Family' }).text).toBe('Color · Family');
    expect(pendingOpLabel(color).text).toBe('Color · cal-1');
  });

  it('says why a retried op failed, on one capped line', () => {
    const label = pendingOpLabel({
      ...op,
      attempts: 40,
      lastError: "Google isn't working right now (503).\n    at stack frame",
    });
    expect(label.retry).toBe('retrying (40×)');
    expect(label.reason).toBe("Google isn't working right now (503).");
    const long = pendingOpLabel({
      ...op,
      attempts: 1,
      lastError: `403: ${'x'.repeat(400)}`,
    });
    expect(long.reason).toHaveLength(160);
    expect(long.reason?.endsWith('…')).toBe(true);
  });

  it('says that a discarded move still waits for Google', () => {
    const label = pendingOpLabel({
      ...op,
      attempts: 1,
      discarded: true,
      kind: 'move',
      lastError: 'given up; asking Google where it is',
    });
    expect(label.retry).toBe('discarded — asking Google whether it had moved');
    expect(label.reason).toBeNull();
    // Any other change shows so while its discard asks: a moment, or
    // until Google can be reached for a delete or a redraw of a series.
    expect(pendingOpLabel({ ...op, attempts: 1, discarded: true }).retry).toBe(
      'discarded — asking Google what it has',
    );
  });

  it('gives no reason before a failure or while a conflict waits for a choice', () => {
    expect(pendingOpLabel({ ...op, lastError: 'stale' }).reason).toBeNull();
    expect(pendingOpLabel({ ...op, attempts: 3 }).reason).toBeNull();
    const parked = pendingOpLabel({ ...op, attempts: 1, conflict: {}, lastError: '412' });
    expect(parked.reason).toBeNull();
    expect(parked.retry).toBe('changed on Google — choose a version');
  });
});

describe('unsyncedLabel', () => {
  it('says what the list holds: waiting, rejected, or both', () => {
    expect(unsyncedLabel(0, 0)).toBeNull();
    expect(unsyncedLabel(1, 0)).toBe('1 unsynced change');
    expect(unsyncedLabel(3, 0)).toBe('3 unsynced changes');
    expect(unsyncedLabel(0, 1)).toBe('1 rejected change');
    expect(unsyncedLabel(0, 2)).toBe('2 rejected changes');
    expect(unsyncedLabel(2, 1)).toBe('2 unsynced, 1 rejected');
  });
});

describe('accountBadge', () => {
  it('counts what waits and what was rejected while something waits', () => {
    expect(accountBadge(2, 1, false)).toEqual({ count: 3, kind: 'waiting' });
    expect(accountBadge(1, 0, true)).toEqual({ count: 1, kind: 'waiting' });
  });

  // A rejected change is kept for a month: counted first, it hid the
  // only sign on the tabs that an account is signed out.
  it('shows the sign-in dot over a count of rejected changes alone', () => {
    expect(accountBadge(0, 2, true)).toEqual({ kind: 'dot' });
    expect(accountBadge(0, 0, true)).toEqual({ kind: 'dot' });
  });

  it('counts the rejected ones when nothing else is to say', () => {
    expect(accountBadge(0, 2, false)).toEqual({ count: 2, kind: 'rejected' });
    expect(accountBadge(0, 0, false)).toBeNull();
  });
});
