import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { MirrorPage } from './MirrorPage.tsx';

interface AlertButton {
  readonly onPress?: () => void;
  readonly text: string;
}

const state = vi.hoisted(() => ({
  buttons: [] as ReadonlyArray<AlertButton>,
  /** Settles the deletion under way. */
  deletion: { fail: (_error: Error) => {}, finish: () => {} },
  focused: true,
  /** Takes the screen on top away, whichever it is. */
  goBack: vi.fn(),
  next: 0,
  slots: [] as Array<{ value: unknown }>,
}));

// Node has no React Native to render the page with: its state is kept
// here and its rows are read from what it returns.
const kept = vi.hoisted(() => <T,>(initial: () => T): { value: T } => {
  const index = state.next++;
  state.slots[index] ??= { value: initial() };
  return state.slots[index] as { value: T };
});
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useReducer: <S, E>(reducer: (state: S, event: E) => S, initial: S) => {
    const slot = kept(() => initial);
    return [
      slot.value,
      (event: E) => {
        slot.value = reducer(slot.value, event);
      },
    ];
  },
  useRef: <T,>(current: T) => kept(() => ({ current })).value,
  useState: <T,>(initial: T) => {
    const slot = kept(() => initial);
    return [
      slot.value,
      (next: T | ((current: T) => T)) => {
        slot.value = typeof next === 'function' ? (next as (current: T) => T)(slot.value) : next;
      },
    ];
  },
}));
vi.mock('react-native', () => ({
  Alert: {
    alert: (_title: string, _message: string, buttons: ReadonlyArray<AlertButton>) => {
      state.buttons = buttons;
    },
  },
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'm1' }),
  useNavigation: () => ({ goBack: state.goBack, isFocused: () => state.focused }),
  useRouter: () => ({ back: state.goBack }),
}));
vi.mock('../GroupedList.tsx', () => ({
  ActionRow: () => null,
  Chevron: () => null,
  Footer: () => null,
  Row: () => null,
  Section: () => null,
  SettingsPage: () => null,
  SwitchRow: () => null,
}));
vi.mock('./MirrorEditSheet.tsx', () => ({ MirrorEditSheet: () => null }));
vi.mock('@calendar/app-state', async () => ({
  ...(await import('../../../../../packages/app-state/src/action.ts')),
  draftOf: (definition: object) => ({ ...definition }),
  refLabel: () => 'Work',
  useBackendMutations: () => ({
    deleteMirror: () =>
      new Promise<void>((resolve, reject) => {
        state.deletion = { fail: reject, finish: resolve };
      }),
    runMirrorsNow: () => Promise.resolve(),
  }),
  useMirrors: () => [
    {
      definition: {
        destination: {},
        fields: { description: false, location: true, title: true },
        filters: { allDay: 'copy', declined: 'skip', free: 'copy', private: 'busy' },
        id: 'm1',
        monthsAhead: 3,
        name: 'Family',
        sources: [],
      },
      enabled: true,
      status: { copies: 0, pending: 0, state: 'upToDate' },
    },
  ],
}));

interface Shown {
  readonly children?: ReactNode;
  readonly disabled?: boolean;
  readonly footer?: ReactNode;
  readonly initial?: unknown;
  readonly onClose?: () => void;
  readonly onPress?: () => void;
  readonly testID?: string;
}

/** Everything the page shows now, footers included. */
const shown = (): ReadonlyArray<Shown> => {
  state.next = 0;
  const found: Array<Shown> = [];
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (isValidElement<Shown>(node)) {
      found.push(node.props);
      visit(node.props.children);
      visit(node.props.footer);
    }
  };
  visit(MirrorPage());
  return found;
};
const row = (testID: string) => shown().find((props) => props.testID === testID);
const sheet = () => shown().find((props) => props.initial !== undefined);
const startDeleting = () => {
  row('mirror-delete-m1')?.onPress?.();
  state.buttons.find((button) => button.text === 'Delete and remove copies')?.onPress?.();
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  state.focused = true;
  state.goBack.mockClear();
  state.slots = [];
});

it('goes back to the list once the mirror is deleted', async () => {
  startDeleting();
  expect(state.goBack).not.toHaveBeenCalled();
  state.deletion.finish();
  await settled();
  expect(state.goBack).toHaveBeenCalledTimes(1);
});

it('leaves the screen alone that was opened while the mirror was being deleted', async () => {
  startDeleting();
  state.focused = false;
  state.deletion.finish();
  await settled();
  expect(state.goBack).not.toHaveBeenCalled();
});

it('takes one deletion at a time', async () => {
  startDeleting();
  expect(row('mirror-delete-m1')?.disabled).toBe(true);
  state.deletion.fail(new Error('Try again in a moment.'));
  await settled();
  expect(row('mirror-delete-m1')?.disabled).toBe(false);
});

it('keeps a failed deletion on the page when a run ends after it', async () => {
  startDeleting();
  state.deletion.fail(new Error('Try again in a moment.'));
  await settled();
  row('mirror-run-m1')?.onPress?.();
  await settled();
  expect(shown().some((props) => props.children === 'Try again in a moment.')).toBe(true);
});

it('keeps an editor open when the save of an earlier one ends', () => {
  row('mirror-edit-m1')?.onPress?.();
  const earlier = sheet();
  earlier?.onClose?.();
  expect(sheet()).toBeUndefined();
  row('mirror-edit-m1')?.onPress?.();
  // The earlier editor's save, left by Cancel, closes what it was opened for.
  earlier?.onClose?.();
  expect(sheet()).toBeDefined();
  sheet()?.onClose?.();
  expect(sheet()).toBeUndefined();
});
