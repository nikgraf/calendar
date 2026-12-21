import { isValidElement } from 'react';
import { expect, it, vi } from 'vite-plus/test';
import type { StartupFailureText } from '../startupFailureText.ts';

const state = vi.hoisted(() => ({ answer: null as StartupFailureText | null }));
vi.mock('react-native', () => ({
  SafeAreaView: 'SafeAreaView',
  ScrollView: 'ScrollView',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
}));
vi.mock('./theme.ts', () => ({ useStyles: () => ({}) }));
vi.mock('../backend.ts', () => ({ startSync: vi.fn() }));
vi.mock('@calendar/app-state', () => ({ useLoaded: () => ({ value: state.answer }) }));

const { StartupGate } = await import('./StartupFailure.tsx');

const tabs = 'the tabs';

it('shows the tabs once the backend started', () => {
  state.answer = null;
  expect(StartupGate({ children: tabs })).toBe(tabs);
});

// Every tab read the failed runtime: the calendar's orb turned for good
// and Tasks said "Nothing to do.".
it('shows why in place of the tabs when the backend did not start', () => {
  const answer = { detail: 'Delete Solunivo and install it again.', message: 'Cannot open' };
  state.answer = answer;
  const shown = StartupGate({ children: tabs });
  expect(isValidElement<{ failure?: StartupFailureText }>(shown) && shown.props.failure).toBe(
    answer,
  );
});
