import { encodeSettingsCode } from '@calendar/core/settingsCode';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { CodePasteField } from './CodePasteField.tsx';

const state = vi.hoisted(() => ({ next: 0, slots: [] as Array<{ value: unknown }> }));

// Node has no React Native to render the field with: its state is kept
// here and the input is read from what it returns.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: <T,>(initial: T) => {
    const index = state.next++;
    const slot = (state.slots[index] ??= { value: initial });
    return [
      slot.value,
      (next: T) => {
        slot.value = next;
      },
    ];
  },
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: () => ({}) },
  Text: () => null,
  TextInput: () => null,
  View: () => null,
}));
vi.mock('../theme.ts', () => ({
  useStyles: () => ({}),
  useTheme: () => ({ colors: {} }),
}));

interface Input {
  readonly onChangeText: (value: string) => void;
  readonly onSubmitEditing: () => void;
  readonly testID: string;
  readonly value: string;
}

const isInput = (props: unknown): props is Input =>
  typeof props === 'object' && props !== null && 'testID' in props && props.testID === 'code-paste';

const find = (node: ReactNode): Input | undefined => {
  if (Array.isArray(node)) {
    return node.map(find).find((input) => input !== undefined);
  }
  if (!isValidElement<{ readonly children?: ReactNode }>(node)) {
    return undefined;
  }
  return isInput(node.props) ? node.props : find(node.props.children);
};

const read: Array<string> = [];
const field = (): Input => {
  state.next = 0;
  const input = find(CodePasteField({ onCode: (code) => read.push(code) }));
  if (!input) {
    throw new Error('no field');
  }
  return input;
};

beforeEach(() => {
  read.length = 0;
  state.slots.length = 0;
});

const codeOf = (email: string) =>
  encodeSettingsCode({ accounts: [{ calendars: [], email, kind: 'google' }], version: 1 });

it('reads a second code pasted while the first is still in the field', () => {
  const first = codeOf('one@example.com');
  const second = codeOf('two@example.com');
  field().onChangeText(first);
  // iOS pastes at the cursor, which stands behind the first code.
  field().onChangeText(field().value + second);
  expect(read).toEqual([first, second]);
  expect(field().value).toBe(second);
  field().onSubmitEditing();
  expect(read).toEqual([first, second, second]);
});
