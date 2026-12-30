import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { NOTIFICATIONS_BLOCKED } from './notificationRefusal.ts';

/** A checkbox's change, or the birthday list's new reminders. */
type Change = (
  change: ReadonlyArray<never> | { readonly target: { readonly checked: boolean } },
) => void;
type Setting = 'birthday' | 'event' | 'task';

const state = vi.hoisted(() => ({
  /** How the next save ends: macOS's answer when it asks, or a failure. */
  answer: (_asked: boolean): Promise<boolean> => Promise.resolve(true),
  drawn: 'event' as 'birthday' | 'event' | 'task',
  failure: {
    birthday: null as string | null,
    event: null as string | null,
    task: null as string | null,
  },
  held: 0,
  leave: [] as Array<() => void>,
  selection: null as unknown,
  settings: { birthday: {}, event: {}, task: {} } as Record<
    'birthday' | 'event' | 'task',
    Record<string, unknown>
  >,
}));
// A section's first state is its last failure; the others keep what they start with.
// It reads one shared state.
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: (initial: unknown) => {
    const { drawn } = state;
    state.held += 1;
    if (state.held > 1) {
      const isSelection = typeof initial === 'object' && state.selection !== null;
      return [isSelection ? state.selection : initial, () => {}];
    }
    return [
      state.failure[drawn],
      (next: string | null) => {
        state.failure[drawn] = next;
      },
    ];
  },
  useSyncExternalStore: (
    subscribe: (listener: () => void) => () => void,
    read: () => unknown,
  ): unknown => {
    state.leave.push(subscribe(() => {}));
    return read();
  },
}));
vi.mock('@calendar/app-state', async () => ({
  ...(await vi.importActual<object>('../../../packages/app-state/src/birthdayReminderRows.ts')),
  errorMessage: String,
  useBackendMutations: () => ({}),
  useBirthdayPeople: () => null,
  useBirthdayReminderOverrides: () => [],
  useBirthdayReminderSettings: () => null,
  useEventNotificationSettings: () => null,
  useLessonTried: () => () => {},
  useSettingsEditor: () => {
    const { drawn } = state;
    return [
      state.settings[drawn],
      async (change: Record<string, boolean>) => {
        const before = state.settings[drawn];
        state.settings[drawn] = { ...before, ...change };
        // As the Mac answers: macOS is asked only as a switch turns on.
        const asked = change['enabled'] === true || change['invitations'] === true;
        try {
          return { notificationsGranted: await state.answer(asked) };
        } catch (error) {
          state.settings[drawn] = before;
          throw error;
        }
      },
    ];
  },
  useTaskNotificationSettings: () => null,
}));

const { BirthdayRemindersSection } = await import('./BirthdayRemindersSection.tsx');
const { EventNotificationsSection } = await import('./EventNotificationsSection.tsx');
const { TaskNotificationsSection } = await import('./TaskNotificationsSection.tsx');

interface Props {
  readonly 'aria-label'?: string;
  readonly children?: ReactNode;
  readonly onChange?: Change;
  readonly onError?: (error: unknown) => void;
  readonly onSaved?: () => void;
  readonly reminders?: ReadonlyArray<unknown>;
  readonly role?: string;
}

const find = (node: ReactNode, wanted: (props: Props) => boolean): Props | undefined => {
  if (Array.isArray(node)) {
    return node.map((child: ReactNode) => find(child, wanted)).find(Boolean);
  }
  if (!isValidElement<Props>(node)) {
    return undefined;
  }
  return wanted(node.props) ? node.props : find(node.props.children, wanted);
};

const draw = (setting: Setting): ReactNode => {
  state.drawn = setting;
  state.held = 0;
  switch (setting) {
    case 'birthday':
      return BirthdayRemindersSection();
    case 'event':
      return EventNotificationsSection();
    case 'task':
      return TaskNotificationsSection();
  }
};
const line = (setting: Setting) =>
  find(draw(setting), ({ role }) => role === 'status')?.children ?? null;
const settle = () => new Promise((done) => setTimeout(done, 0));
const click = async (setting: Setting, label: string, checked: boolean) => {
  find(draw(setting), (props) => props['aria-label'] === label)!.onChange!({ target: { checked } });
  await settle();
};
const macOS = (allows: boolean) => {
  state.answer = (asked) => Promise.resolve(!asked || allows);
};

const EVENTS = 'Notify me before events';
const BIRTHDAYS = 'Remind me about birthdays';
const TASKS = 'Notify me about tasks';

beforeEach(() => {
  for (const leave of state.leave.splice(0)) {
    leave();
  }
  state.selection = null;
  state.failure = { birthday: null, event: null, task: null };
  state.settings = {
    birthday: { enabled: false, reminders: [] },
    event: { enabled: false, includeAppleCalendar: false, invitations: false },
    task: { enabled: false, includeAppleReminders: false, time: '09:00' },
  };
  macOS(false);
});

describe.each([
  ['event', EVENTS, 'Also for Apple Calendar events'],
  ['task', TASKS, 'Also for Apple Reminders'],
] as const)('the %s section, refused by macOS', (setting, main, also) => {
  it('says so through other changes, until it is off', async () => {
    await click(setting, main, true);
    expect(line(setting)).toBe(NOTIFICATIONS_BLOCKED);
    await click(setting, also, true);
    expect(line(setting)).toBe(NOTIFICATIONS_BLOCKED);
    await click(setting, main, false);
    expect(line(setting)).toBeNull();
  });

  it('says so again after a change that failed', async () => {
    await click(setting, main, true);
    state.answer = () => Promise.reject(new Error('disk full'));
    await click(setting, also, true);
    expect(line(setting)).toContain('disk full');
    macOS(false);
    await click(setting, also, true);
    expect(line(setting)).toBe(NOTIFICATIONS_BLOCKED);
  });

  it('says nothing when the refusal comes after it was turned off', async () => {
    const waiting: Array<(granted: boolean) => void> = [];
    state.answer = () => new Promise((done) => waiting.push(done));
    await click(setting, main, true);
    macOS(false);
    await click(setting, main, false);
    waiting[0]!(false);
    await settle();
    expect(line(setting)).toBeNull();
  });
});

it.each([
  ['task', TASKS],
  ['birthday', BIRTHDAYS],
] as const)('believes a yes that the %s section got', async (setting, main) => {
  await click('event', EVENTS, true);
  macOS(true);
  await click(setting, main, true);
  expect(line('event')).toBeNull();
});

it('says so under birthday reminders too, until they are off', async () => {
  await click('birthday', BIRTHDAYS, true);
  find(draw('birthday'), (props) => props.reminders !== undefined)!.onChange!([]);
  await settle();
  expect(line('birthday')).toBe(NOTIFICATIONS_BLOCKED);
  await click('birthday', BIRTHDAYS, false);
  expect(line('birthday')).toBeNull();
});

it('keeps saying it while invitations are still on', async () => {
  await click('event', EVENTS, true);
  await click('event', 'Notify me about invitations', true);
  await click('event', EVENTS, false);
  expect(line('event')).toBe(NOTIFICATIONS_BLOCKED);
});

it("keeps saying so behind one person's failed save", async () => {
  await click('birthday', BIRTHDAYS, true);
  state.selection = { kind: 'person', person: { day: 1, displayName: 'Ada', month: 2 } };
  const detail = find(draw('birthday'), (props) => props.onSaved !== undefined)!;
  detail.onError!('disk full');
  expect(line('birthday')).toBe('disk full');
  detail.onSaved!();
  expect(line('birthday')).toBe(NOTIFICATIONS_BLOCKED);
});
