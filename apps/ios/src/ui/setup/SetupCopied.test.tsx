import type { EventNotificationSettings } from '@calendar/core';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import type { NotificationPermission } from '../../notifications.ts';
import { SetupCopied } from './SetupCopied.tsx';

const state = vi.hoisted(() => ({
  /** Set on the first render, as an effect that never runs again. */
  followed: false,
  listeners: new Set<(state: string) => void>(),
  next: 0,
  permission: 'undetermined' as NotificationPermission,
  saved: [] as Array<unknown>,
  settings: { enabled: true, includeAppleCalendar: false } as EventNotificationSettings,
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
  useEffect: (effect: () => void) => {
    if (!state.followed) {
      state.followed = true;
      effect();
    }
  },
  useEffectEvent: <T,>(callback: T) => callback,
  useLayoutEffect: (effect: () => void) => effect(),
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
      (next: T) => {
        slot.value = next;
      },
    ];
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_: string, listener: (state: string) => void) => {
      state.listeners.add(listener);
      return { remove: () => state.listeners.delete(listener) };
    },
  },
  StyleSheet: { create: () => ({}) },
  Text: () => null,
  View: () => null,
}));
vi.mock('@calendar/app-state', async () => ({
  ...(await import('../../../../../packages/app-state/src/loaded.ts')),
  useAccounts: () => [],
  useBirthdayReminderSettings: () => null,
  useEventNotificationSettings: () => state.settings,
  useGuardedMutations: () => ({
    setEventNotificationSettings: (settings: unknown) => {
      state.saved.push(settings);
      state.permission = 'granted';
      return Promise.resolve();
    },
  }),
  useTaskNotificationSettings: () => null,
}));
vi.mock('../../notifications.ts', () => ({
  notificationPermission: () => Promise.resolve(state.permission),
}));
vi.mock('../GroupedList.tsx', () => ({
  Avatar: () => null,
  CapsuleButton: () => null,
  Footer: () => null,
  IconTile: () => null,
  Row: () => null,
  Rows: () => null,
}));
vi.mock('../settings/SettingsContext.tsx', () => ({
  useSettingsConnections: () => ({ contacts: 'authorized', error: null }),
}));
vi.mock('../settings/SettingsRoot.tsx', () => ({}));
vi.mock('../theme.ts', () => ({ useStyles: () => ({}), useTheme: () => ({ colors: {} }) }));
vi.mock('./SetupContext.tsx', () => ({ useSetup: () => ({ imported: null }) }));
vi.mock('./SetupScreen.tsx', () => ({
  SetupButton: () => null,
  SetupNote: () => null,
  SetupScreen: () => null,
}));

interface Shown {
  readonly accessory?: ReactNode;
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly testID?: string;
}

/** The Alerts row's button, as the page shows it now. */
const allowAlerts = (): Shown | undefined => {
  state.next = 0;
  let found: Shown | undefined;
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (isValidElement<Shown>(node)) {
      if (node.props.testID === 'setup-copied-allow-alerts') {
        found = node.props;
      }
      visit(node.props.accessory);
      visit(node.props.children);
    }
  };
  visit(SetupCopied());
  return found;
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The app behind a question of iOS's, then in front again. */
const answered = async (permission: NotificationPermission) => {
  state.permission = permission;
  for (const phase of ['inactive', 'active']) {
    for (const listener of state.listeners) {
      listener(phase);
    }
  }
  await settled();
};

beforeEach(async () => {
  state.followed = false;
  state.listeners.clear();
  state.permission = 'undetermined';
  state.saved = [];
  state.slots = [];
  allowAlerts();
  await settled();
});

it.each(['granted', 'denied'] as const)(
  'takes the Alerts row away once iOS was answered elsewhere: %s',
  async (permission) => {
    expect(allowAlerts()).toBeDefined();
    await answered(permission);
    expect(allowAlerts()).toBeUndefined();
  },
);

it('keeps the Alerts row when the app comes back and iOS was not asked', async () => {
  await answered('undetermined');
  expect(allowAlerts()).toBeDefined();
});

it('asks by saving the switched-on setting as it is, then takes the row away', async () => {
  allowAlerts()?.onPress?.();
  await settled();
  expect(state.saved).toEqual([state.settings]);
  expect(allowAlerts()).toBeUndefined();
});
