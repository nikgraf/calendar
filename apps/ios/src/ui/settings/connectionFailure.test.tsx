import type { Account, SettingsImportSummary } from '@calendar/core';
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  /** What the next connect or sign-in fails with. */
  failure: '',
  /** The account whose page is open. */
  id: 'a',
  /** The Apple accounts a copied setup still has to connect. */
  next: 0,
  pending: [] as SettingsImportSummary['appleAccountsPending'],
  slots: [] as Array<unknown>,
  /** What the provider hands its pages. */
  value: undefined as unknown,
}));

// Node has no React Native to render the pages with: the provider's state
// is kept here, and a page is read from what it returns.
const kept = vi.hoisted(() => <T,>(make: () => T): T => {
  const index = state.next++;
  if (!(index in state.slots)) {
    state.slots[index] = make();
  }
  return state.slots[index] as T;
});
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: <T,>(callback: T) => kept(() => callback),
  useContext: () => state.value,
  useEffect: () => {},
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => kept(() => ({ current })),
  useState: <T,>(value: T) => {
    const slot = kept(() => ({ value }));
    return [
      slot.value,
      (next: T) => {
        slot.value = next;
      },
    ];
  },
}));
vi.mock('react-native', () => ({
  ActionSheetIOS: {},
  Alert: {},
  AppState: {},
  Linking: {
    openSettings: () =>
      state.failure === '' ? Promise.resolve() : Promise.reject(new Error(state.failure)),
  },
  StyleSheet: { create: () => ({}) },
  Text: () => null,
  View: () => null,
}));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-router', () => ({
  Stack: { Toolbar: Object.assign(() => null, { Button: () => null }) },
  useLocalSearchParams: () => ({ id: state.id }),
  useRouter: () => ({}),
}));
const fail = vi.hoisted(() => () => Promise.reject(new Error(state.failure)));
const signedOut = vi.hoisted(
  () =>
    (id: string): Pick<Account, 'email' | 'id' | 'provider' | 'status'> => ({
      email: `${id}@example.com`,
      id,
      provider: 'google',
      status: 'reauth_required',
    }),
);
vi.mock('@calendar/app-state', () => {
  const mutations = {
    addAccount: fail,
    connectAppleCalendar: fail,
    connectContacts: fail,
    connectReminders: fail,
  };
  const accounts = [signedOut('a'), signedOut('b')];
  return {
    appleCalendarStatusCopy: () => '',
    contactsStatusCopy: () => '',
    errorMessage: (error: Error) => error.message,
    googleAsksCopy: () => '',
    remindersStatusCopy: () => '',
    useAccounts: () => accounts,
    useBackendMutations: () => mutations,
    useBirthdayReminderSettings: () => undefined,
    useCalendars: () => [],
    useEventNotificationSettings: () => undefined,
    useGuardedMutations: () => ({}),
    useLoaded: () => ({}),
    useMirrors: () => [],
    usePendingOps: () => [],
    usePendingOpsRead: () => undefined,
    useRejectedChanges: () => [],
    useSyncStatus: () => [],
    useTaskLists: () => [],
    useTaskNotificationSettings: () => undefined,
  };
});
const client = vi.hoisted(() => async () => {
  const { Effect } = await import('effect');
  return { status: Effect.succeed('authorized') };
});
vi.mock('../../appleCalendarClient.ts', async () => ({ iosAppleCalendarClient: await client() }));
vi.mock('../../contactsClient.ts', async () => ({ iosContactsClient: await client() }));
vi.mock('../../remindersClient.ts', async () => ({ iosRemindersClient: await client() }));
vi.mock('../GroupedList.tsx', () => ({
  ActionRow: () => null,
  Avatar: () => null,
  CapsuleButton: () => null,
  Footer: () => null,
  IconTile: () => null,
  LeadingSpace: () => null,
  LeadingSymbol: () => null,
  NavRow: () => null,
  PageHero: () => null,
  Row: () => null,
  Rows: () => null,
  Section: () => null,
  SettingsPage: () => null,
  VisibilityRow: () => null,
}));
vi.mock('../../notifications.ts', () => ({ notificationPermission: undefined }));
vi.mock('../lossAlert.ts', () => ({}));
vi.mock('../theme.ts', () => ({ useStyles: () => ({}), useTheme: () => ({ colors: {} }) }));
vi.mock('./NewCalendarRow.tsx', () => ({ NewCalendarRow: () => null }));
vi.mock('../setup/SetupContext.tsx', () => ({
  useSetup: () => ({
    imported: {
      appleAccountsPending: state.pending,
      googleAccountsToAdd: [],
      notes: [],
      settingsChanged: [],
      visibilityChanges: 0,
      visibilityPending: 0,
    },
    sources: {},
    stepPosition: () => undefined,
  }),
}));
vi.mock('../setup/SetupScreen.tsx', () => ({
  SetupButton: () => null,
  SetupNote: () => null,
  SetupPoint: () => null,
  SetupScreen: () => null,
}));

const { SettingsProvider } = await import('./SettingsContext.tsx');
const { AccountPage } = await import('./AccountPage.tsx');
const { DevicePage } = await import('./DevicePage.tsx');
const { SettingsRoot } = await import('./SettingsRoot.tsx');
const { SetupApple } = await import('../setup/SetupApple.tsx');
const { SetupCopied } = await import('../setup/SetupCopied.tsx');
const { SetupGoogle } = await import('../setup/SetupGoogle.tsx');
type Connections = ReturnType<typeof import('./SettingsContext.tsx').useSettingsConnections>;

const account = (id: string) => () => {
  state.id = id;
  return AccountPage();
};
const pages = {
  'Account A': account('a'),
  'Account B': account('b'),
  'On This iPhone': DevicePage,
  Settings: SettingsRoot,
  'Setup: Apple Calendar': () => SetupApple({ provider: 'calendar' }),
  'Setup: Copied': SetupCopied,
  'Setup: Google': SetupGoogle,
  'Setup: Reminders': () => SetupApple({ provider: 'reminders' }),
};

const render = (): Connections => {
  state.next = 0;
  const provider = SettingsProvider({ children: null });
  if (!isValidElement<{ value: Connections }>(provider)) {
    throw new Error('SettingsProvider rendered nothing');
  }
  state.value = provider.props.value;
  return provider.props.value;
};

/** The red lines of a page, as it shows them now. */
const failures = (page: () => ReactNode): ReadonlyArray<ReactNode> => {
  render();
  const found: Array<ReactNode> = [];
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (isValidElement<{ children?: ReactNode; tone?: string }>(node)) {
      if (node.props.tone === 'danger' && typeof node.props.children === 'string') {
        found.push(node.props.children);
      }
      visit(node.props.children);
    }
  };
  visit(page());
  return found;
};
const showing = (message: string) =>
  Object.entries(pages).flatMap(([name, page]) => (failures(page).includes(message) ? [name] : []));

beforeEach(() => {
  state.pending = [];
  state.slots.length = 0;
});

it.each([
  {
    act: (connections: Connections) => connections.addAccount({ loginHint: 'a@example.com' }),
    on: ['Account A', 'Settings', 'Setup: Copied', 'Setup: Google'],
    what: 'one account signing in again',
  },
  {
    act: (connections: Connections) => connections.addAccount(),
    on: ['Settings', 'Setup: Google'],
    what: 'a new account signing in',
  },
  {
    act: (connections: Connections) => connections.openSettings(),
    message: 'Could not open Settings: No.',
    on: ['On This iPhone', 'Settings'],
    what: "opening iOS's Settings",
  },
  {
    act: (connections: Connections) => connections.connectDevice('calendar'),
    message: 'Could not connect Apple Calendar: No.',
    on: ['On This iPhone', 'Settings', 'Setup: Apple Calendar'],
    what: 'connecting Apple Calendar',
  },
  {
    act: (connections: Connections) => connections.connectDevice('contacts'),
    message: 'Could not connect Contacts: No.',
    on: ['On This iPhone', 'Settings', 'Setup: Copied'],
    what: 'connecting Contacts',
  },
])('shows what $what failed with only where it was offered', async ({ act, message, on }) => {
  state.failure = 'No.';
  await act(render());
  expect(showing(message ?? 'No.')).toEqual(on);
});

it('shows a failed Apple Calendar on a copied setup that has it to connect', async () => {
  state.failure = 'No.';
  state.pending = [{ kind: 'apple-calendar', pendingCount: 1 }];
  await render().connectDevice('calendar');
  expect(failures(SetupCopied)).toEqual(['Could not connect Apple Calendar: No.']);
});

it("forgets that iOS's Settings did not open once they do", async () => {
  state.failure = 'No.';
  await render().openSettings();
  expect(failures(DevicePage)).toEqual(['Could not open Settings: No.']);
  state.failure = '';
  await render().openSettings();
  expect(failures(DevicePage)).toEqual([]);
});

// Its failure is said on this step alone: the next one would pass it over.
it('keeps the setup on the Google step while a sign-in runs', async () => {
  const onward = () => {
    render();
    const step = SetupGoogle();
    return isValidElement<{ actions: ReactNode }>(step) &&
      isValidElement<{ disabled?: boolean }>(step.props.actions)
      ? step.props.actions.props.disabled !== true
      : undefined;
  };
  state.failure = 'No.';
  expect(onward()).toBe(true);
  const signingIn = render().addAccount();
  expect(onward()).toBe(false);
  await signingIn;
  expect(onward()).toBe(true);
});
