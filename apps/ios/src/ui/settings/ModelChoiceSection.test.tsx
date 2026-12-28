import type { EndpointProbe } from '@calendar/ai';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { ModelChoiceSection } from './ModelChoiceSection.tsx';

const state = vi.hoisted(() => ({
  /** Answers the tests under way, oldest first. */
  answers: [] as Array<(result: EndpointProbe) => void>,
  choice: { baseUrl: 'http://server.example.com/v1', hasApiKey: false, kind: 'openai', model: '' },
  next: 0,
  /** A save waits for this, when set. */
  save: undefined as Promise<void> | undefined,
  slots: [] as Array<{ value: unknown }>,
}));

// Node has no React Native to render the section with: its state is kept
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
vi.mock('../GroupedList.tsx', () => ({
  ActionRow: () => null,
  CheckRow: () => null,
  FieldRow: () => null,
  Section: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@calendar/app-state', async () => ({
  ...(await import('../../../../../packages/app-state/src/action.ts')),
  useLatest: <T,>(value: T) => {
    const slot = kept(() => ({ current: value }));
    slot.value.current = value;
    return slot.value;
  },
}));
vi.mock('../../modelChoice.ts', () => ({
  modelChoice: () => state.choice,
  setModelChoice: async (changes: { apiKey?: string; baseUrl: string; model: string }) => {
    await state.save;
    state.choice = {
      ...state.choice,
      baseUrl: changes.baseUrl,
      hasApiKey: state.choice.hasApiKey || changes.apiKey !== undefined,
      model: changes.model,
    };
  },
  testServer: () =>
    new Promise<EndpointProbe>((resolve) => {
      state.answers.push(resolve);
    }),
  useModelChoice: () => state.choice,
}));

interface Shown {
  readonly onChangeText?: (value: string) => void;
  readonly onPress?: () => void;
  readonly subtitle?: string;
  readonly testID?: string;
  readonly value?: string;
}

/** The row as the section shows it now. */
const row = (testID: string): Shown | undefined => {
  state.next = 0;
  let found: Shown | undefined;
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (isValidElement<Shown & { readonly children?: ReactNode }>(node)) {
      if (node.props.testID === testID) {
        found = node.props;
      }
      visit(
        typeof node.type === 'function'
          ? (node.type as (props: unknown) => ReactNode)(node.props)
          : node.props.children,
      );
    }
  };
  visit(ModelChoiceSection());
  return found;
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const press = async (testID: string) => {
  row(testID)?.onPress?.();
  await settled();
};
const type = (testID: string, value: string) => row(testID)?.onChangeText?.(value);
const answer = async (result: EndpointProbe) => {
  state.answers.shift()?.(result);
  await settled();
};

const REFUSED: EndpointProbe = { models: [], reachable: false, unauthorized: true };
const REACHED: EndpointProbe = { models: ['large'], reachable: true };

beforeEach(() => {
  state.answers = [];
  state.choice = {
    baseUrl: 'http://server.example.com/v1',
    hasApiKey: false,
    kind: 'openai',
    model: '',
  };
  state.save = undefined;
  state.slots = [];
});

it('says nothing of the key refused before, once the right one is saved', async () => {
  await press('model-test');
  await answer(REFUSED);
  expect(row('model-test')?.subtitle).toBe('The server refused the API key');
  type('model-key', 'right');
  await press('model-save');
  expect(row('model-key')?.value).toBe('');
  expect(row('model-save')?.subtitle).toBe('Saved');
  expect(row('model-test')?.subtitle).toBeUndefined();
});

it('drops the answer to a test from before the key was typed and saved', async () => {
  await press('model-test');
  type('model-key', 'right');
  await press('model-save');
  await answer(REFUSED);
  expect(row('model-test')?.subtitle).toBeUndefined();
});

it('keeps the answer of a key tested and then saved, and fills the model from it', async () => {
  type('model-key', 'right');
  await press('model-test');
  expect(row('model-test')?.subtitle).toBe('Checking…');
  await answer(REACHED);
  expect(row('model-name')?.value).toBe('large');
  await press('model-save');
  expect(row('model-save')?.subtitle).toBe('Saved');
  expect(row('model-test')?.subtitle).toBe('Reachable · 1 model');
});

it('takes nothing from a server whose URL was edited meanwhile', async () => {
  await press('model-test');
  type('model-url', 'http://other.example.com/v1');
  await answer(REACHED);
  expect(row('model-name')?.value).toBe('');
  expect(row('model-test')?.subtitle).toBeUndefined();
});

it('keeps what is typed while a save is still out, and no result of a test since', async () => {
  const save = Promise.withResolvers<void>();
  state.save = save.promise;
  type('model-url', 'http://first.example.com/v1');
  await press('model-save');
  type('model-url', 'http://second.example.com/v1');
  await press('model-test');
  await answer(REACHED);
  save.resolve();
  await settled();
  expect(state.choice.baseUrl).toBe('http://first.example.com/v1');
  expect(row('model-url')?.value).toBe('http://second.example.com/v1');
  expect(row('model-test')?.subtitle).toBeUndefined();
  expect(row('model-save')?.subtitle).toBeUndefined();
});
