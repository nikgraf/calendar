import { isValidElement, type ReactNode } from 'react';
import type { QuickAddModelOptions } from '@calendar/app-state';
import { TaskRecord, Temporal } from '@calendar/core';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  busy: false,
  /** `useState`'s values, by the order of the calls: they outlive a render. */
  cells: [] as Array<unknown>,
  completed: vi.fn(),
  dismissKeyboard: vi.fn(),
  fontScale: 1,
  held: false,
  kind: 'reminder',
  next: 0,
  onPhrase: undefined as QuickAddModelOptions['onPhrase'] | undefined,
  picker: vi.fn<(options: { options: Array<string> }, choose: (index: number) => void) => void>(),
  refusal: undefined as string | undefined,
  sendSaid: undefined as ((words: string) => Promise<void>) | undefined,
  submit: vi.fn(() => Promise.resolve()),
  switchTo: vi.fn(),
  unsaved: false,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => {},
  useEffectEvent: <T,>(callback: T) => callback,
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(initial: T) => {
    const at = state.next++;
    if (!(at in state.cells)) {
      state.cells[at] = initial;
    }
    return [state.cells[at], (value: T) => (state.cells[at] = value)];
  },
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: {},
  ActionSheetIOS: { showActionSheetWithOptions: state.picker },
  Alert: {},
  Keyboard: { dismiss: state.dismissKeyboard },
  Modal: 'Modal',
  ScrollView: 'ScrollView',
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
  Text: 'Text',
  useWindowDimensions: () => ({ fontScale: state.fontScale, width: 390 }),
  View: 'View',
}));
vi.mock('react-native-reanimated', () => ({ default: { View: 'Animated.View' } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('@calendar/app-state', async () => ({
  ...(await import('../../../../packages/app-state/src/viewSwitch.ts')),
  demoesLesson: () => false,
  editorTitle: () => ({ noun: 'reminder', verb: 'Edit' }),
  openingWords: () => undefined,
  useLatched: (value: boolean) => value,
  useLatest: (current: unknown) => {
    const at = state.next++;
    const ref = state.cells[at] ?? { current };
    state.cells[at] = ref;
    return Object.assign(ref, { current });
  },
  useMarkLesson: () => () => Promise.resolve(),
  useQuickAddModel: ({ onPhrase }: QuickAddModelOptions) => {
    state.onPhrase = onPhrase;
    return { busy: state.busy, held: state.held, submit: state.submit };
  },
  useSaidOnOpen: ({ send }: { readonly send: (words: string) => Promise<void> }) => {
    state.sendSaid = send;
  },
  useThreadEditor: () => ({
    assistant: 'saved',
    drafts: [],
    eventModel: { busy: false },
    kinds: {
      available: ['event', 'reminder'],
      kind: state.kind,
      mode: state.kind === 'event' ? 'event' : 'todo',
      switchTo: state.switchTo,
    },
    onPhrase: () => Promise.resolve(state.refusal),
    steps: { line: [], of: 0 },
    taskModel: { busy: false, provider: 'apple', toggleCompletion: state.completed },
    unsaved: state.unsaved,
    write: { busy: false },
  }),
}));
vi.mock('../assistantRuntime.ts', () => ({
  assistantDownload: () => ({}),
  useAssistant: () => ({ jobs: {}, status: 'ready' }),
}));
vi.mock('../assistantSessions.ts', () => ({ sessionSink: {} }));
vi.mock('../backend.ts', () => ({ backendClient: {} }));
vi.mock('../parakeetRuntime.ts', () => ({}));
vi.mock('../speech.ts', () => ({ speech: {} }));
vi.mock('./assistant/AssistantBar.tsx', () => ({
  AssistantBar: 'AssistantBar',
  demoHoldsBar: () => false,
}));
vi.mock('./assistant/AssistantFlow.tsx', () => ({ AssistantFlow: 'AssistantFlow' }));
vi.mock('./assistant/AssistantModelNotice.tsx', () => ({
  AssistantModelNotice: 'AssistantModelNotice',
  ServerStandInNote: 'ServerStandInNote',
}));
vi.mock('./assistant/AssistantView.tsx', () => ({ AssistantView: 'AssistantView' }));
vi.mock('./assistant/DraftPager.tsx', () => ({ DraftPager: 'DraftPager' }));
vi.mock('./assistant/StepPill.tsx', () => ({ StepPill: 'StepPill' }));
vi.mock('./assistant/SwitchCapsule.tsx', () => ({ SwitchCapsule: 'SwitchCapsule' }));
vi.mock('./assistant/TuckAway.tsx', () => ({ TuckAway: 'TuckAway' }));
vi.mock('./assistant/useKeyboardInset.ts', () => ({ useKeyboardInset: () => 0 }));
vi.mock('./assistant/UseStepCard.tsx', () => ({ UseStepCard: 'UseStepCard' }));
vi.mock('./assistant/useViewSwitch.ts', () => ({
  SwitchAnchorContext: 'SwitchAnchorContext',
  useViewSwitch: (view: 'assistant' | 'form') => ({ state: { kind: 'rest', view } }),
}));
vi.mock('./BirthdayDetail.tsx', () => ({ BirthdayDetail: 'BirthdayDetail' }));
vi.mock('./discardGuard.tsx', () => ({ SwipeGuard: 'SwipeGuard', useDiscard: () => ({}) }));
vi.mock('./editSheetShared.ts', () => ({ useSheetStyles: () => ({}) }));
vi.mock('./EventEditForm.tsx', () => ({ EventEditForm: 'EventEditForm' }));
vi.mock('./FlashView.tsx', () => ({ FieldFlashContext: 'FieldFlashContext', FlashView: 'Flash' }));
vi.mock('./GroupedList.tsx', () => ({ Row: 'Row', Section: 'Section' }));
vi.mock('./lesson/LessonBanner.tsx', () => ({ LessonBanner: 'LessonBanner' }));
vi.mock('./OwnSafeAreaView.ts', () => ({ OwnSafeAreaView: 'OwnSafeAreaView' }));
vi.mock('./ReminderEditForm.tsx', () => ({ ReminderEditForm: 'ReminderEditForm' }));
vi.mock('./SegmentedControl.tsx', () => ({ SegmentedControl: 'SegmentedControl' }));
vi.mock('./SheetButton.tsx', () => ({ SheetButton: 'SheetButton' }));
vi.mock('./TaskCheck.tsx', () => ({ TaskCheck: 'TaskCheck' }));
vi.mock('./TaskEditForm.tsx', () => ({ TaskEditForm: 'TaskEditForm' }));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  groupedGround: () => '#ffffff',
  useTheme: () => ({ colors: {} }),
}));

const { EventEditSheet } = await import('./EventEditSheet.tsx');

interface Props {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly onTyping?: (typing: boolean) => void;
  readonly testID?: string;
  readonly typing?: boolean;
}

/** The first element that fits, the sheet's own function components drawn on the way. */
const find = (
  node: ReactNode,
  fits: (type: unknown, props: Props) => boolean,
): Props | undefined => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, fits);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (!isValidElement<Props>(node)) {
    return undefined;
  }
  if (fits(node.type, node.props)) {
    return node.props;
  }
  const { type } = node;
  return typeof type === 'function'
    ? // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the sheet's own components are plain functions of their props
      find((type as (props: Props) => ReactNode)(node.props), fits)
    : find(node.props.children, fits);
};

const task = TaskRecord.make({
  accountId: 'apple-reminders',
  id: 'reminder',
  listId: 'work',
  provider: 'apple',
  status: 'needsAction',
  title: 'Call Alex',
  updatedAt: 1,
});

const draw = (opensOn: 'assistant' | 'form') => {
  state.next = 0;
  return EventEditSheet({
    calendars: [],
    onClose: () => {},
    opensOn,
    presentation: 'route',
    seed: { initialDate: Temporal.PlainDate.from('2026-12-26') },
    task,
    taskLists: [],
    timeZone: 'UTC',
  });
};
const bar = () => find(draw('assistant'), (type) => type === 'AssistantBar');
const menu = () => find(draw('form'), (_, { testID }) => testID === 'editor-kind');

beforeEach(() => {
  state.busy = false;
  state.cells = [];
  state.completed.mockClear();
  state.dismissKeyboard.mockClear();
  state.fontScale = 1;
  state.held = false;
  state.kind = 'reminder';
  state.picker.mockClear();
  state.refusal = undefined;
  state.submit.mockClear();
  state.switchTo = vi.fn();
  state.unsaved = false;
});

it('uses the current editor when a preview lands while the large-text Kind menu is open', () => {
  state.fontScale = 2;
  state.kind = 'event';
  menu()?.onPress?.();
  const opened = state.picker.mock.lastCall;
  expect(opened?.[0].options).toEqual(['Event', 'Reminder', 'Cancel']);
  const previous = state.switchTo;
  state.kind = 'reminder';
  state.switchTo = vi.fn();
  menu();
  opened?.[1](0);
  expect(state.switchTo).toHaveBeenCalledExactlyOnceWith('event');
  expect(previous).not.toHaveBeenCalled();
});

it("closes the Assistant's field once its phrase is taken", async () => {
  bar()?.onTyping?.(true);
  expect(bar()?.typing).toBe(true);
  await state.onPhrase?.('move it to Friday');
  expect(bar()?.typing).toBe(false);
});

it("keeps the Assistant's field open for a phrase that was refused", async () => {
  state.refusal = "That couldn't be read — try rephrasing.";
  bar()?.onTyping?.(true);
  bar();
  await state.onPhrase?.('mumble');
  expect(bar()?.typing).toBe(true);
});

// Words are read for seconds, and the title is typed in the form
// meanwhile, or in another screen once the editor closed: the answer must
// not take that keyboard away.
it('leaves the keyboard to whatever is typed into when a phrase is taken', async () => {
  draw('form');
  await state.onPhrase?.('move it to Friday');
  expect(state.dismissKeyboard).not.toHaveBeenCalled();
});

// Ask's field keeps the focus under the sheet: its keyboard would stay up over it.
it("lets go of Ask's keyboard as the editor says the words it came with", async () => {
  draw('assistant');
  expect(state.dismissKeyboard).not.toHaveBeenCalled();
  await state.sendSaid?.('move it to 3');
  expect(state.dismissKeyboard).toHaveBeenCalledOnce();
  expect(state.submit).toHaveBeenCalledExactlyOnceWith('move it to 3');
});

const completeWith = ({
  busy = false,
  held = false,
  unsaved = false,
}: {
  readonly busy?: boolean;
  readonly held?: boolean;
  readonly unsaved?: boolean;
}) => {
  state.busy = busy;
  state.held = held;
  state.unsaved = unsaved;
  find(draw('form'), (_, { testID }) => testID === 'task-editor-completion')?.onPress?.();
};

it('marks a to-do as done without a question when nothing is held', () => {
  completeWith({});
  expect(state.completed).toHaveBeenCalledExactlyOnceWith(undefined);
});

it.each([
  ['an edit is unsaved', { unsaved: true }],
  ['words to the Assistant are held', { held: true }],
  ['the words Ask opened the editor with are read', { busy: true }],
])('asks before a to-do is marked as done while %s', (_, holds) => {
  completeWith(holds);
  expect(state.completed).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
});
