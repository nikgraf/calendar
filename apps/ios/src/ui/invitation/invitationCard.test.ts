import { EventRecord, type Invitation, Temporal } from '@calendar/core';
import { describe, expect, it } from 'vite-plus/test';
import { cardReducer, currentInvitation, INITIAL_CARD } from './invitationCard.ts';

const invitation = (id: string): Invitation => ({
  answerEventId: id,
  event: EventRecord.make({
    accountId: 'acc',
    calendarId: 'cal',
    endUtc: 2,
    etag: null,
    id,
    isAllDay: false,
    startUtc: 1,
    status: 'confirmed',
    syncedAt: 0,
    syncStatus: 'synced',
    title: id,
    updatedAt: 0,
  }),
  overlaps: [],
  repeats: false,
});
const all = [invitation('a'), invitation('b'), invitation('c')];
const keys = ['acc/cal/a', 'acc/cal/b', 'acc/cal/c'];
const today = Temporal.PlainDate.from('2026-12-11');

describe('the invitation card', () => {
  it('shows the soonest until another is named, and the soonest once that one is answered', () => {
    expect(currentInvitation(INITIAL_CARD, all)?.answerEventId).toBe('a');
    const second = cardReducer(INITIAL_CARD, { keys, kind: 'next' });
    expect(currentInvitation(second, all)?.answerEventId).toBe('b');
    expect(currentInvitation(second, [invitation('a'), invitation('c')])?.answerEventId).toBe('a');
    expect(currentInvitation(INITIAL_CARD, [])).toBeUndefined();
  });

  it('steps through them round to the first', () => {
    let mode = INITIAL_CARD;
    const seen: Array<string | undefined> = [];
    for (let step = 0; step < 3; step += 1) {
      mode = cardReducer(mode, { keys, kind: 'next' });
      seen.push(currentInvitation(mode, all)?.answerEventId);
    }
    expect(seen).toEqual(['b', 'c', 'a']);
  });

  it('remembers the day it left for the way back, across invitations shown', () => {
    const shown = cardReducer(INITIAL_CARD, { from: today, key: keys[1] ?? '', kind: 'show' });
    const again = cardReducer(shown, {
      from: today.add({ days: 6 }),
      key: keys[2] ?? '',
      kind: 'show',
    });
    expect(again).toEqual({ from: today, key: 'acc/cal/c', kind: 'shown' });
    expect(cardReducer(again, { kind: 'back' })).toEqual({ key: 'acc/cal/c', kind: 'one' });
    expect(cardReducer(again, { kind: 'answered' })).toEqual(INITIAL_CARD);
  });

  it('opens and closes the whole list', () => {
    const list = cardReducer(INITIAL_CARD, { kind: 'seeAll' });
    expect(list).toEqual({ kind: 'all' });
    expect(cardReducer(list, { kind: 'done' })).toEqual(INITIAL_CARD);
  });
});
