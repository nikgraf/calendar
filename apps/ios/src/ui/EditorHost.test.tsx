import { EventRecord, type NotificationTarget } from '@calendar/core';
import { expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  event: undefined as unknown,
  requestInvitation: vi.fn(),
  router: { back: vi.fn(), dismissTo: vi.fn(), navigate: vi.fn(), push: vi.fn() },
  tap: undefined as ((target: NotificationTarget) => void) | undefined,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: <T,>(callback: T) => callback,
  useEffect: (effect: () => void) => {
    effect();
  },
  useEffectEvent: <T,>(callback: T) => callback,
  useLayoutEffect: () => {},
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(value: T) => [value, () => {}],
}));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Linking: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-router', () => ({ router: state.router, usePathname: () => '/editor' }));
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

// `navigate('/')` from a route over the tabs (the editor, Settings) pushes a
// second calendar onto it, and the host's `back()` then takes that one
// instead of the sheet. `dismissTo` goes back to the one underneath.
it('takes a tapped invitation to the calendar already there, never a second one', async () => {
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
  state.event = event;
  EditorHostProvider({ children: null });
  state.tap!({
    accountId: 'fixture',
    answerEventId: 'review',
    calendarId: 'primary',
    eventId: 'review',
    kind: 'event',
    startUtc: 1,
  });
  await vi.waitFor(() =>
    expect(state.requestInvitation).toHaveBeenCalledWith({ answerEventId: 'review', event }),
  );
  expect(state.router.dismissTo).toHaveBeenCalledExactlyOnceWith('/');
  expect(state.router.navigate).not.toHaveBeenCalled();
});
