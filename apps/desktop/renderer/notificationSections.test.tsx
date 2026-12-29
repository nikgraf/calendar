import { isValidElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { NOTIFICATIONS_BLOCKED } from './notificationNotice.ts';

type Change = (change: { readonly target: { readonly checked: boolean } }) => void;

const state = vi.hoisted(() => ({
  granted: true,
  notice: null as string | null,
  settings: {} as Record<string, boolean | string>,
}));
// The one state a section holds itself is its notice.
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: () => [
    state.notice,
    (next: string | null | ((current: string | null) => string | null)) => {
      state.notice = typeof next === 'function' ? next(state.notice) : next;
    },
  ],
}));
vi.mock('@calendar/app-state', () => ({
  errorMessage: String,
  useBackendMutations: () => ({}),
  useEventNotificationSettings: () => null,
  useLessonTried: () => () => {},
  useSettingsEditor: () => [
    state.settings,
    (change: Record<string, boolean>) => {
      // As the Mac answers: macOS is asked only as a switch turns on.
      const asked = change['enabled'] === true || change['invitations'] === true;
      state.settings = { ...state.settings, ...change };
      return Promise.resolve({ notificationsGranted: !asked || state.granted });
    },
  ],
  useTaskNotificationSettings: () => null,
}));

const { EventNotificationsSection } = await import('./EventNotificationsSection.tsx');
const { TaskNotificationsSection } = await import('./TaskNotificationsSection.tsx');

interface Props {
  readonly 'aria-label'?: string;
  readonly children?: ReactNode;
  readonly onChange?: Change;
}

const find = (node: ReactNode, label: string): Props | undefined => {
  if (Array.isArray(node)) {
    return node.map((child: ReactNode) => find(child, label)).find(Boolean);
  }
  if (!isValidElement<Props>(node)) {
    return undefined;
  }
  return node.props['aria-label'] === label ? node.props : find(node.props.children, label);
};

const click = async (Section: () => ReactNode, label: string, checked: boolean) => {
  find(Section(), label)!.onChange!({ target: { checked } });
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  state.granted = false;
  state.notice = null;
  state.settings = {
    enabled: false,
    includeAppleCalendar: false,
    includeAppleReminders: false,
    invitations: false,
    time: '09:00',
  };
});

it.each([
  [EventNotificationsSection, 'Notify me before events', 'Also for Apple Calendar events'],
  [TaskNotificationsSection, 'Notify me about tasks', 'Also for Apple Reminders'],
])('%o keeps saying macOS refuses notifications until they are off', async (Section, on, also) => {
  await click(Section, on, true);
  expect(state.notice).toBe(NOTIFICATIONS_BLOCKED);
  await click(Section, also, true);
  expect(state.notice).toBe(NOTIFICATIONS_BLOCKED);
  await click(Section, on, false);
  expect(state.notice).toBeNull();
});

it('takes the refusal back when a switch turned on again is let through', async () => {
  await click(EventNotificationsSection, 'Notify me before events', true);
  // Events off, invitations on: still something macOS refuses.
  await click(EventNotificationsSection, 'Notify me about invitations', true);
  await click(EventNotificationsSection, 'Notify me before events', false);
  expect(state.notice).toBe(NOTIFICATIONS_BLOCKED);
  state.granted = true;
  await click(EventNotificationsSection, 'Notify me before events', true);
  expect(state.notice).toBeNull();
});
