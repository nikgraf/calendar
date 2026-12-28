import type { useThreadEditor } from '@calendar/app-state';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  /** `useState`'s and `useRef`'s values, by the order of the calls: they outlive a render. */
  cells: [] as Array<unknown>,
  next: 0,
}));
const cell = (initial: unknown): number => {
  const at = state.next++;
  if (!(at in state.cells)) {
    state.cells[at] = initial;
  }
  return at;
};
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  use: () => null,
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => state.cells[cell({ current })],
  useState: <T,>(initial: T) => {
    const at = cell(initial);
    return [state.cells[at], (value: T) => (state.cells[at] = value)];
  },
}));
vi.mock('react-native', () => ({
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View',
}));
vi.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
vi.mock('@calendar/ai', () => ({ guideNames: () => ({}) }));
vi.mock('@calendar/app-state', () => ({
  containerNames: () => [],
  draftContainers: () => [],
  versionLabel: () => '',
}));
vi.mock('../theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  useStyles: () => ({}),
  useTheme: () => ({ colors: {} }),
}));
vi.mock('./AssistantCard.tsx', () => ({ AssistantCard: 'AssistantCard' }));
vi.mock('./AssistantGuide.tsx', () => ({
  AssistantGuide: 'AssistantGuide',
  GuideChips: 'GuideChips',
}));
vi.mock('./conversationHold.ts', () => ({ ConversationHoldContext: 'Hold' }));
vi.mock('./DraftQuestions.tsx', () => ({ DraftQuestions: 'DraftQuestions' }));
vi.mock('./useViewSwitch.ts', () => ({ SwitchAnchorContext: 'SwitchAnchorContext' }));

const { AssistantView } = await import('./AssistantView.tsx');

interface Props {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly testID?: string;
}

const find = (
  node: ReactNode,
  fits: (type: unknown, props: Props) => boolean,
): Props | undefined => {
  if (Array.isArray(node)) {
    return node.map((child: ReactNode) => find(child, fits)).find((found) => found !== undefined);
  }
  if (!isValidElement<Props>(node)) {
    return undefined;
  }
  return fits(node.type, node.props) ? node.props : find(node.props.children, fits);
};

/** An empty new item's conversation, a phrase on its way while `pending`. */
const draw = (pending?: string) => {
  state.next = 0;
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- what the conversation reads of the editor
  const editor = {
    assistant: 'new',
    labels: {},
    steps: { at: 0, line: [], locked: false, noChange: new Map(), of: 0 },
  } as unknown as ReturnType<typeof useThreadEditor>;
  const view = AssistantView({
    calendars: [],
    editor,
    onEdit: () => {},
    onPick: () => {},
    pending,
    taskLists: [],
  });
  return {
    guide: find(view, (type) => type === 'AssistantGuide'),
    openGuide: find(view, (_, { testID }) => testID === 'assistant-guide-open')?.onPress,
  };
};

beforeEach(() => {
  state.cells = [];
});

it('does not bring the guide back after a phrase that failed', () => {
  draw().openGuide?.();
  expect(draw().guide).toBeDefined();
  draw('Lunch');
  expect(draw().guide).toBeUndefined();
});
