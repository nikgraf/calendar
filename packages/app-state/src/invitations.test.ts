import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { type ActionEvent, actionReducer, type ActionState, runAction } from './action.ts';
import { NEXT_ANSWER_MS, runAnswer } from './invitations.ts';
import type { WriteSlot } from './oneWrite.ts';

/** A list's side of `useAnswerInvitation`, without React: what was sent, and whether its buttons are off. */
const list = () => {
  const slot: WriteSlot = { current: null };
  const sent: Array<string> = [];
  let state: ActionState = { kind: 'idle' };
  const dispatch = (event: ActionEvent) => {
    state = actionReducer(state, event);
  };
  return {
    answer: (id: string, stored: () => Promise<void> = () => Promise.resolve()) =>
      runAnswer(
        (task) => runAction(slot, dispatch, task),
        () => {
          sent.push(id);
          return stored();
        },
      ),
    sent,
    state: () => state,
  };
};

describe('runAnswer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a double tap’s second tap from answering the next invitation', async () => {
    const { answer, sent, state } = list();
    // Stored, and said so at once: the list moves on.
    expect(await answer('first')).toBe(true);
    await vi.advanceTimersByTimeAsync(NEXT_ANSWER_MS - 1);
    expect(state()).toEqual({ kind: 'running' });
    const second = answer('second');
    await vi.advanceTimersByTimeAsync(1);
    expect(await second).toBe(false);
    expect(sent).toEqual(['first']);
    // A tap of its own answers it.
    expect(state()).toEqual({ kind: 'done', value: undefined });
    expect(await answer('second')).toBe(true);
    expect(sent).toEqual(['first', 'second']);
  });

  it('says a failed answer was not stored, and can be tried again at once', async () => {
    const { answer, sent, state } = list();
    expect(await answer('first', () => Promise.reject(new Error('Offline.')))).toBe(false);
    expect(state()).toEqual({ kind: 'failed', message: 'Offline.' });
    expect(await answer('first')).toBe(true);
    expect(sent).toEqual(['first', 'first']);
  });
});
