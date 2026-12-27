import { beforeEach, expect, it, vi } from 'vite-plus/test';
import type { EditorHold } from './discardGuard.tsx';

const state = vi.hoisted(() => ({
  answer: undefined as ((index: number) => void) | undefined,
  asked: 0,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useImperativeHandle: (ref: { current: unknown } | undefined, make: () => unknown) => {
    if (ref) {
      ref.current = make();
    }
  },
  useRef: <T,>(current: T) => ({ current }),
}));
vi.mock('react-native', () => ({
  ActionSheetIOS: {
    showActionSheetWithOptions: (_options: unknown, answer: (index: number) => void) => {
      state.asked += 1;
      state.answer = answer;
    },
  },
}));
vi.mock('expo-router', () => ({ usePreventRemove: () => {} }));
vi.mock('@calendar/app-state', () => ({
  DISCARD_ANSWERS: { discard: 'Discard Changes', keep: 'Keep Editing' },
}));

const { useDiscard } = await import('./discardGuard.tsx');

const DISCARD = 0;
const KEEP = 1;

/** The editor's ways out, and what the host holds of it. */
const Editor = (unsaved: boolean) => {
  const hold: { current: EditorHold | null } = { current: null };
  const onCancel = vi.fn();
  const onClose = vi.fn();
  const ways = useDiscard({
    held: false,
    hold,
    onCancel,
    onClose,
    open: true,
    question: 'Discard?',
    unsaved,
    writing: false,
  });
  return { hold: hold.current!, onCancel, onClose, ways };
};
const answer = async (index: number) => {
  state.answer!(index);
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  state.answer = undefined;
  state.asked = 0;
});

it('leaves an editor that holds nothing at once', () => {
  const { hold } = Editor(false);
  const then = vi.fn();
  hold.leave(then);
  expect(hold.holds).toBe(false);
  expect(then).toHaveBeenCalledOnce();
  expect(state.asked).toBe(0);
});

it('asks before something from outside replaces unsaved changes', async () => {
  const { hold } = Editor(true);
  const kept = vi.fn();
  hold.leave(kept);
  expect(state.asked).toBe(1);
  await answer(KEEP);
  expect(kept).not.toHaveBeenCalled();
  const left = vi.fn();
  hold.leave(left);
  expect(state.asked).toBe(2);
  await answer(DISCARD);
  expect(left).toHaveBeenCalledOnce();
});

// A reminder tapped while Cancel's question is up; and a shared settings
// code, whose URL the router takes to `/` as well: the swipe guard asks.
it('goes on with what came from outside while the question was up', async () => {
  const { hold, onCancel, onClose, ways } = Editor(true);
  const then = vi.fn();
  ways.cancel();
  hold.leave(then);
  ways.swipe();
  expect(state.asked).toBe(1);
  await answer(DISCARD);
  expect(then).toHaveBeenCalledOnce();
  expect(onCancel).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
