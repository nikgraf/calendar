import { isValidElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';

/** One mounted provider's hooks, in call order. */
interface Mounted {
  cleanups: Array<() => void>;
  next: number;
  slots: Array<unknown>;
}

const state = vi.hoisted(() => ({
  /** What each Google sign-in was asked with, oldest first. */
  asked: [] as Array<unknown>,
  connect: undefined as (() => Promise<{ granted: boolean }>) | undefined,
  mounted: undefined as Mounted | undefined,
  reads: 0,
  /** What iOS reports now, for every permission. */
  status: 'notDetermined',
}));

/** Keeps what `make` returned on the first render, as the hooks with stable dependencies do. */
const kept = vi.hoisted(() => <T,>(make: (mounted: Mounted) => T): T => {
  const mounted = state.mounted!;
  const index = mounted.next++;
  if (!(index in mounted.slots)) {
    mounted.slots[index] = make(mounted);
  }
  return mounted.slots[index] as T;
});

// Two providers on screen at once need state of their own, and Node has
// no React Native to render them with.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: <T,>(callback: T) => kept(() => callback),
  useEffect: (effect: () => () => void) => {
    kept((mounted) => mounted.cleanups.push(effect()));
  },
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
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Linking: {},
}));
vi.mock('@calendar/app-state', () => {
  const mutations = {
    addAccount: (params: unknown) => {
      state.asked.push(params);
      return Promise.resolve();
    },
    connectAppleCalendar: () => state.connect!(),
    connectContacts: () => state.connect!(),
    connectReminders: () => state.connect!(),
  };
  return {
    errorMessage: (error: Error) => error.message,
    useBackendMutations: () => mutations,
  };
});
const client = vi.hoisted(() => async () => {
  const { Effect } = await import('effect');
  return {
    status: Effect.sync(() => {
      state.reads += 1;
      return state.status;
    }),
  };
});
vi.mock('../../appleCalendarClient.ts', async () => ({ iosAppleCalendarClient: await client() }));
vi.mock('../../contactsClient.ts', async () => ({ iosContactsClient: await client() }));
vi.mock('../../remindersClient.ts', async () => ({ iosRemindersClient: await client() }));

const { SettingsProvider } = await import('./SettingsContext.tsx');
type Connections = ReturnType<typeof import('./SettingsContext.tsx').useSettingsConnections>;

const unmounts: Array<() => void> = [];

const mount = async () => {
  const mounted: Mounted = { cleanups: [], next: 0, slots: [] };
  const shown = (): Connections => {
    state.mounted = mounted;
    mounted.next = 0;
    const provider = SettingsProvider({ children: null });
    if (!isValidElement<{ value: Connections }>(provider)) {
      throw new Error('SettingsProvider rendered nothing');
    }
    return provider.props.value;
  };
  const unmount = () => {
    for (const cleanup of mounted.cleanups.splice(0)) {
      cleanup();
    }
  };
  unmounts.push(unmount);
  shown();
  await vi.advanceTimersByTimeAsync(0);
  return { shown, unmount };
};

/** iOS records the prompt's answer a second after the connect came back. */
const answerLate = (granted: boolean, status: string) => {
  state.connect = () => {
    setTimeout(() => {
      state.status = status;
    }, 1000);
    return Promise.resolve({ granted });
  };
};

beforeEach(() => {
  state.asked.length = 0;
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  state.status = 'notDetermined';
});
afterEach(() => {
  for (const unmount of unmounts.splice(0)) {
    unmount();
  }
  vi.useRealTimers();
});

it.each([
  { granted: true, status: 'authorized' },
  { granted: false, status: 'denied' },
])(
  'shows Settings the late "$status" a lesson over it was answered with',
  async ({ granted, status }) => {
    const settings = await mount();
    const lesson = await mount();
    answerLate(granted, status);
    const connected = lesson.shown().connectDevice('contacts');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await connected).toBe(granted);
    expect(lesson.shown().contacts).toBe(status);
    expect(settings.shown().contacts).toBe(status);
    expect(settings.shown().busy).toBe(false);
  },
);

it('forgets a failed Contacts connection only once a lesson connected it', async () => {
  state.status = 'authorized';
  const settings = await mount();
  state.connect = () => Promise.reject(new Error('The database is busy.'));
  await settings.shown().connectDevice('contacts');
  expect(settings.shown().contactsConnectionFailed).toBe(true);

  const lesson = await mount();
  state.connect = () => Promise.resolve({ granted: false });
  await lesson.shown().connectDevice('contacts');
  await vi.advanceTimersByTimeAsync(0);
  expect(settings.shown().contactsConnectionFailed).toBe(true);

  state.connect = () => Promise.resolve({ granted: true });
  await lesson.shown().connectDevice('reminders');
  await vi.advanceTimersByTimeAsync(0);
  expect(settings.shown().contactsConnectionFailed).toBe(true);

  await lesson.shown().connectDevice('contacts');
  await vi.advanceTimersByTimeAsync(0);
  expect(settings.shown().contactsConnectionFailed).toBe(false);
});

it('waits for full access to replace write-only after a grant', async () => {
  state.status = 'writeOnly';
  const settings = await mount();
  answerLate(true, 'fullAccess');
  const connected = settings.shown().connectDevice('calendar');
  await vi.advanceTimersByTimeAsync(2000);
  expect(await connected).toBe(true);
  expect(settings.shown().calendar).toBe('fullAccess');
});

it('reads nothing for a provider that is gone', async () => {
  state.status = 'authorized';
  const settings = await mount();
  const lesson = await mount();
  settings.unmount();
  state.connect = () => Promise.resolve({ granted: true });
  state.reads = 0;
  await lesson.shown().connectDevice('contacts');
  await vi.advanceTimersByTimeAsync(0);
  // The lesson's own three statuses, once.
  expect(state.reads).toBe(3);
});

it('hands a Google sign-in the choices it was started with', async () => {
  const settings = await mount();
  await settings.shown().addAccount({ contacts: false, tasks: false });
  await settings.shown().addAccount({ contacts: true, loginHint: 'someone@example.com' });
  await settings.shown().addAccount();
  expect(state.asked).toEqual([
    { contacts: false, tasks: false },
    { contacts: true, loginHint: 'someone@example.com' },
    {},
  ]);
  expect(settings.shown().busy).toBe(false);
});
