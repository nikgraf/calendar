import { beforeEach, expect, it, vi } from 'vite-plus/test';

/** What the box's scale was last told to do, and React's refs and effects between renders. */
const box = vi.hoisted(() => ({
  hooks: [] as Array<unknown>,
  next: 0,
  scale: { value: 1 },
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void, deps: ReadonlyArray<unknown>) => {
    const at = box.next++;
    const before = box.hooks[at] as ReadonlyArray<unknown> | undefined;
    box.hooks[at] = deps;
    if (before === undefined || deps.some((dep, index) => dep !== before[index])) {
      effect();
    }
  },
  useRef: <T,>(value: T) => (box.hooks[box.next++] ??= { current: value }),
}));
vi.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
vi.mock('react-native-reanimated', () => ({
  default: { View: 'Animated.View' },
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: () => box.scale,
  withSequence: () => 'pop',
  withSpring: (value: number) => value,
  withTiming: (value: number) => value,
}));
vi.mock('./theme.ts', () => ({
  chipTextColor: () => '#ffffff',
  useTheme: () => ({ colors: {}, scheme: 'light' }),
}));

const { TaskCheck } = await import('./TaskCheck.tsx');

/** One commit of the box; the scale it leaves behind. */
const commit = (checked: boolean, pressed: boolean) => {
  box.next = 0;
  TaskCheck({ checked, pressed, size: 'list' });
  return box.scale.value;
};

beforeEach(() => {
  box.hooks.length = 0;
  box.scale.value = 1;
  commit(false, false);
});

it('pops when the task is done before a quick tap is let go of', () => {
  // React Native keeps a press for 130 ms, however short the tap.
  expect(commit(false, true)).toBe(0.86);
  expect(commit(true, true)).toBe('pop');
  expect(commit(true, false)).toBe('pop');
  // The next press moves the box again.
  expect(commit(true, true)).toBe(0.86);
  expect(commit(true, false)).toBe(1);
});

it('pops when the task is done with the release or after it', () => {
  commit(false, true);
  expect(commit(true, false)).toBe('pop');
  commit(false, false);
  commit(false, true);
  expect(commit(false, false)).toBe(1);
  expect(commit(true, false)).toBe('pop');
});
