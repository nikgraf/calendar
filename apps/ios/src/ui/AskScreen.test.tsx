import type { AskJob, ModelStatus } from '@calendar/ai';
import type { QuickAddModelOptions } from '@calendar/app-state';
import { LESSON_ASK_QUESTION } from '@calendar/core';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  ask: undefined as AskJob | undefined,
  focused: true,
  modelAsk: vi.fn(),
  params: {},
  quick: undefined as QuickAddModelOptions | undefined,
  status: 'ready' as ModelStatus | null,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => {},
  useEffectEvent: <T,>(callback: T) => callback,
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(value: T) => [value, () => {}],
}));
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  StyleSheet: { absoluteFill: {}, create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('expo-router', () => ({
  router: {},
  useIsFocused: () => state.focused,
  useLocalSearchParams: () => state.params,
}));
vi.mock('@calendar/app-state', () => ({
  useAskThread: ({ ask }: { readonly ask: typeof state.ask }) => {
    state.ask = ask;
    return { pending: null, today: '2026-12-26', turns: [] };
  },
  useCalendars: () => [],
  useMarkLesson: () => () => Promise.resolve(),
  useQuickAddModel: (options: QuickAddModelOptions) => {
    state.quick = options;
    return { busy: false };
  },
  useTaskLists: () => [],
  useTimeZones: () => ({ loaded: true, primary: 'UTC' }),
}));
vi.mock('../assistantRuntime.ts', () => ({
  useAssistant: () => ({ jobs: { ask: state.modelAsk }, status: state.status }),
}));
vi.mock('../backend.ts', () => ({ backendClient: {} }));
vi.mock('../speech.ts', () => ({ speech: {} }));
vi.mock('./assistant/AssistantBar.tsx', () => ({ AssistantBar: 'AssistantBar' }));
vi.mock('./assistant/AssistantModelNotice.tsx', () => ({
  AssistantModelNotice: 'AssistantModelNotice',
  ServerStandInNote: 'ServerStandInNote',
}));
vi.mock('./EditorHost.tsx', () => ({ useEditorHost: () => ({}) }));
vi.mock('./lesson/LessonBanner.tsx', () => ({ LessonBanner: 'LessonBanner' }));
vi.mock('./OwnSafeAreaView.ts', () => ({ OwnSafeAreaView: 'OwnSafeAreaView' }));
vi.mock('./searchHandoff.ts', () => ({ handToSearch: () => {} }));
vi.mock('./SearchRows.tsx', () => ({ EventRow: 'EventRow', TaskRow: 'TaskRow' }));
vi.mock('./theme.ts', () => ({ useStyles: () => ({}), useTheme: () => ({ colors: {} }) }));
vi.mock('./Toast.tsx', () => ({ NoticeStack: 'NoticeStack' }));

const { AskScreen } = await import('./AskScreen.tsx');

/** Whether the screen tells dictation that there is nothing to say a phrase to. */
const microphoneOff = (): boolean | undefined => {
  AskScreen();
  return state.quick?.off;
};

beforeEach(() => {
  state.focused = true;
  state.modelAsk.mockReset();
  state.params = {};
  state.status = 'ready';
});

it('leaves the microphone to the bar while the bar is up', () => {
  expect(microphoneOff()).toBe(false);
});

it('ends the microphone when another tab comes in front', () => {
  state.focused = false;
  expect(microphoneOff()).toBe(true);
});

// The chosen model server stopped answering while dictation was on: the
// notice took the bar's place, stop button included, and it listened on.
it.each(['unavailable', 'not-ready', null] as const)(
  'ends the microphone when the bar goes (%s)',
  (status) => {
    state.status = status;
    expect(microphoneOff()).toBe(true);
  },
);

// A follow-up still read when the model server went: the demo knows the
// lesson's question alone, and answered "try rephrasing".
it('asks the demo the lesson’s question only', async () => {
  state.params = { at: '1', lesson: '1', q: LESSON_ASK_QUESTION };
  state.status = 'unavailable';
  AskScreen();
  const input = { calendars: [], taskLists: [], timeZone: 'UTC', today: '2026-12-26' };
  await state.ask?.({ ...input, question: LESSON_ASK_QUESTION });
  expect(state.modelAsk).not.toHaveBeenCalled();
  await state.ask?.({ ...input, question: 'When is my dentist?' });
  expect(state.modelAsk).toHaveBeenCalledOnce();
});
