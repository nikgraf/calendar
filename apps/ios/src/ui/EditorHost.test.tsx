import { EventRecord, type NotificationTarget } from '@calendar/core';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { EditorHost } from './EditorHost.tsx';

const state = vi.hoisted(() => ({
  event: undefined as unknown,
  requestInvitation: vi.fn(),
  router: { back: vi.fn(), dismissTo: vi.fn(), navigate: vi.fn(), push: vi.fn() },
  tap: undefined as ((target: NotificationTarget) => void) | undefined,
}));
/** The host's hooks between renders: state, refs and effects survive as in React. */
const hooks = vi.hoisted(() => {
  const slots: Array<unknown> = [];
  const kept = {
    effects: [] as Array<() => void>,
    index: 0,
    slot: <T,>(initial: () => T): { value: T } => {
      const index = kept.index;
      kept.index += 1;
      slots[index] ??= { value: initial() };
      return slots[index] as { value: T };
    },
    slots,
  };
  return kept;
});
const keepEffect = (effect: () => (() => void) | undefined, deps: ReadonlyArray<unknown>) => {
  const last = hooks.slot(() => ({
    cleanup: undefined as (() => void) | undefined,
    deps: undefined as ReadonlyArray<unknown> | undefined,
  }));
  if (last.value.deps?.every((dep, index) => Object.is(dep, deps[index]))) {
    return;
  }
  hooks.effects.push(() => {
    last.value.cleanup?.();
    last.value = { cleanup: effect(), deps };
  });
};
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: <T,>(callback: T) => callback,
  useEffect: keepEffect,
  useEffectEvent: <T,>(callback: T) => callback,
  useLayoutEffect: keepEffect,
  useRef: <T,>(current: T) => hooks.slot(() => ({ current })).value,
  useState: <T,>(initial: T) => {
    const kept = hooks.slot(() => initial);
    return [
      kept.value,
      (next: T | ((current: T) => T)) => {
        kept.value = typeof next === 'function' ? (next as (current: T) => T)(kept.value) : next;
      },
    ];
  },
}));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Linking: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-router', () => ({ router: state.router, usePathname: () => '/' }));
vi.mock('@calendar/app-state', () => ({
  findNotificationEvent: () => Promise.resolve(state.event),
  useCalendars: () => [],
  useCaptureModel: () => ({ dismiss: () => {}, state: { kind: 'idle' } }),
  useNewEventSettings: () => {},
  useTaskLists: () => [],
  useTimeZones: () => ({ loaded: false }),
  useUpdateOnboarding: () => () => Promise.resolve(),
}));
vi.mock('../assistantRuntime.ts', () => ({ useAssistant: () => ({ jobs: {} }) }));
vi.mock('../backend.ts', () => ({ backendClient: {} }));
vi.mock('../incomingShare.ts', () => ({ takeIncomingShare: () => undefined }));
vi.mock('../launchUrl.ts', () => ({ launchUrl: () => Promise.resolve(null) }));
vi.mock('../model.ts', () => ({ modelFixture: false, textRecognizer: {} }));
vi.mock('../notifications.ts', () => ({
  subscribeNotificationTaps: (tap: (target: NotificationTarget) => void) => {
    state.tap = tap;
  },
}));
vi.mock('../onboarding.ts', () => ({}));
vi.mock('../settingsCodeInbox.ts', () => ({}));
vi.mock('./CaptureBanner.tsx', () => ({ CaptureBanner: 'CaptureBanner' }));
vi.mock('./EventDetailSheet.tsx', () => ({ EventDetailSheet: 'EventDetailSheet' }));
vi.mock('./EventEditSheet.tsx', () => ({ EventEditSheet: 'EventEditSheet' }));
vi.mock('./invitation/invitationRequests.ts', () => ({
  requestInvitation: state.requestInvitation,
}));
vi.mock('./RouteFade.tsx', () => ({ RouteFade: 'RouteFade' }));
vi.mock('./TaskDetailSheet.tsx', () => ({ TaskDetailSheet: 'TaskDetailSheet' }));
vi.mock('./TaskFoldSheet.tsx', () => ({ TaskFoldSheet: 'TaskFoldSheet' }));

const { EditorHostProvider } = await import('./EditorHost.tsx');

/** Renders the host as React would after a change, and returns what it offers the screens. */
const render = (): EditorHost => {
  hooks.index = 0;
  const { value } = EditorHostProvider({ children: null }).props as { value: EditorHost };
  for (const effect of hooks.effects.splice(0)) {
    effect();
  }
  return value;
};

const event = EventRecord.make({
  accountId: 'fixture',
  calendarId: 'primary',
  endUtc: 2,
  etag: null,
  id: 'review',
  isAllDay: false,
  startUtc: 1,
  status: 'confirmed',
  syncedAt: 0,
  syncStatus: 'synced',
  title: 'Design review',
  updatedAt: 1,
});
const reminder: NotificationTarget = {
  accountId: 'fixture',
  calendarId: 'primary',
  eventId: 'review',
  kind: 'event',
  startUtc: 1,
};

/** An event's sheet is up, and an invitation's notification is tapped over it. */
const tapInvitationOverSheet = async () => {
  render().openEvent(event);
  // The first render shows the sheet's content, the second has it settled.
  render();
  render().onEditorShown();
  expect(state.router.push).toHaveBeenCalledExactlyOnceWith('/editor');
  state.tap!({ ...reminder, answerEventId: 'review' });
  await vi.waitFor(() =>
    expect(state.requestInvitation).toHaveBeenCalledWith({ answerEventId: 'review', event }),
  );
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  hooks.slots.length = 0;
  state.event = event;
});
afterEach(() => {
  vi.useRealTimers();
});

// `navigate('/')` from a route over the tabs (the editor, Settings) pushes a
// second calendar onto it. `dismissTo` goes back to the one underneath and
// takes the sheet's route along, so a `back()` of the host's own would have
// nothing left to pop.
it('takes a tapped invitation to the calendar under the open sheet, in one move', async () => {
  await tapInvitationOverSheet();
  render();
  expect(state.router.dismissTo).toHaveBeenCalledExactlyOnceWith('/');
  expect(state.router.navigate).not.toHaveBeenCalled();
  expect(state.router.back).not.toHaveBeenCalled();
});

it('opens a reminder tapped right after an invitation once the old sheet has gone', async () => {
  await tapInvitationOverSheet();
  state.tap!(reminder);
  await vi.advanceTimersByTimeAsync(0);
  render();
  const host = render();
  expect(state.router.push).toHaveBeenCalledOnce();
  host.onEditorDismissed();
  render();
  expect(state.router.push).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(500);
  render();
  render();
  expect(state.router.push).toHaveBeenCalledTimes(2);
  expect(state.router.back).not.toHaveBeenCalled();
});
