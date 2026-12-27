import type { CaptureSource } from '@calendar/ai';
import { EventRecord, type NotificationTarget, Temporal } from '@calendar/core';
import type { ReactElement, RefObject } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { EditorHold } from './discardGuard.tsx';
import type { EditorHost } from './EditorHost.tsx';

const state = vi.hoisted(() => ({
  capture: vi.fn(),
  code: null as string | null,
  deliverSettingsCode: vi.fn(),
  dismissCapture: vi.fn(),
  event: undefined as unknown,
  requestInvitation: vi.fn(),
  resume: undefined as ((state: string) => void) | undefined,
  router: { back: vi.fn(), dismissTo: vi.fn(), navigate: vi.fn(), push: vi.fn() },
  share: undefined as { discard: () => void; source: CaptureSource } | undefined,
  single: undefined as ((prefill: unknown, notes: string) => void) | undefined,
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
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      state.resume = listener;
      return { remove: () => {} };
    },
  },
  Linking: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-router', () => ({ router: state.router, usePathname: () => '/' }));
vi.mock('@calendar/app-state', () => ({
  findNotificationEvent: () => Promise.resolve(state.event),
  findNotificationTask: () => Promise.resolve({ id: 'milk' }),
  useCalendars: () => [],
  useCaptureModel: ({ onSingle }: { onSingle: typeof state.single }) => {
    state.single = onSingle;
    return { dismiss: state.dismissCapture, start: state.capture, state: { kind: 'idle' } };
  },
  useNewEventSettings: () => {},
  useTaskLists: () => [],
  useTimeZones: () => ({ loaded: false }),
  useUpdateOnboarding: () => () => Promise.resolve(),
}));
vi.mock('../assistantRuntime.ts', () => ({ useAssistant: () => ({ jobs: {} }) }));
vi.mock('../backend.ts', () => ({ backendClient: {} }));
vi.mock('../incomingShare.ts', () => ({
  settingsCodeOf: () => state.code,
  takeIncomingShare: () => state.share,
}));
vi.mock('../launchUrl.ts', () => ({ launchUrl: () => Promise.resolve(null) }));
vi.mock('../model.ts', () => ({ modelFixture: false, textRecognizer: {} }));
vi.mock('../notifications.ts', () => ({
  subscribeNotificationTaps: (tap: (target: NotificationTarget) => void) => {
    state.tap = tap;
  },
}));
vi.mock('../onboarding.ts', () => ({}));
vi.mock('../settingsCodeInbox.ts', () => ({ deliverSettingsCode: state.deliverSettingsCode }));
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
  state.code = null;
  state.event = event;
  state.share = undefined;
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

/** A new event's editor is up and holds changes; `leave` hears what wants to take its place. */
const holdingEditor = () => {
  render().editEvent({ initialDate: Temporal.PlainDate.from('2026-12-27') });
  render();
  const host = render();
  host.onEditorShown();
  const fade = host.renderRoute() as ReactElement<{
    item: unknown;
    render: (item: unknown) => ReactElement<{ hold: RefObject<EditorHold | null> }>;
  }>;
  const leave = vi.fn<EditorHold['leave']>();
  fade.props.render(fade.props.item).props.hold.current = { leave };
  expect(state.router.push).toHaveBeenCalledExactlyOnceWith('/editor');
  return leave;
};

/** What the editor route shows now, or null. */
const shownKind = (): unknown =>
  (render().renderRoute() as ReactElement<{ item: { kind: string } }> | null)?.props.item.kind;

it('asks an editor that holds changes before a tapped reminder takes its place', async () => {
  const leave = holdingEditor();
  state.tap!(reminder);
  await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
  render();
  expect(shownKind()).toBe('edit');
  leave.mock.calls[0]![0]();
  render();
  expect(shownKind()).toBe('detail');
});

it('asks an editor that holds changes before a tapped invitation leaves it', async () => {
  const leave = holdingEditor();
  state.tap!({ ...reminder, answerEventId: 'review' });
  await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
  expect(state.router.dismissTo).not.toHaveBeenCalled();
  expect(state.requestInvitation).not.toHaveBeenCalled();
  leave.mock.calls[0]![0]();
  expect(state.router.dismissTo).toHaveBeenCalledExactlyOnceWith('/');
  expect(state.requestInvitation).toHaveBeenCalledOnce();
});

it('keeps an editor that holds changes up when something is shared, and reads the share', () => {
  const leave = holdingEditor();
  state.share = { discard: () => {}, source: { kind: 'text', text: 'Dinner at 7' } };
  state.resume!('active');
  render();
  expect(state.capture).toHaveBeenCalledOnce();
  expect(shownKind()).toBe('edit');
  expect(state.router.back).not.toHaveBeenCalled();
  // Discard Changes closes the editor and goes on to the share: also when a
  // reminder had asked first, whose own way on would let the share go.
  leave.mock.calls[0]![0]();
  render();
  expect(state.router.back).toHaveBeenCalledOnce();
});

it('asks an editor that holds changes before a shared settings code closes it', async () => {
  const leave = holdingEditor();
  state.code = 'code';
  state.share = { discard: () => {}, source: { kind: 'text', text: 'code' } };
  state.resume!('active');
  render();
  expect(state.router.back).not.toHaveBeenCalled();
  leave.mock.calls[0]![0]();
  render();
  expect(state.router.back).toHaveBeenCalledOnce();
  render().onEditorDismissed();
  await vi.advanceTimersByTimeAsync(500);
  expect(state.deliverSettingsCode).toHaveBeenCalledExactlyOnceWith('code', state.router);
});

it('asks an editor that holds changes before a tapped to-do takes its place', async () => {
  const leave = holdingEditor();
  state.tap!({
    accountId: 'fixture',
    dueDate: '2026-12-27',
    kind: 'task',
    listId: 'list',
    taskId: 'milk',
  });
  await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
  render();
  expect(shownKind()).toBe('edit');
  leave.mock.calls[0]![0]();
  render();
  expect(shownKind()).toBe('task-detail');
});

it('keeps a share that waits behind an editor when a reminder takes its place', async () => {
  const leave = holdingEditor();
  // Shared with Keep Editing, and read since: its thread waits.
  state.single!({ date: '2026-12-27' }, 'Dinner at 7');
  render();
  state.tap!(reminder);
  await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
  leave.mock.calls[0]![0]();
  render();
  expect(shownKind()).toBe('detail');
  expect(state.dismissCapture).not.toHaveBeenCalled();
  // The reminder's sheet closes: the thread opens.
  render().onEditorDismissed();
  render();
  await vi.advanceTimersByTimeAsync(500);
  render();
  render();
  expect(shownKind()).toBe('edit');
});

it('lets a share go when a reminder is tapped with no editor up', async () => {
  render();
  state.tap!(reminder);
  await vi.waitFor(() => expect(state.dismissCapture).toHaveBeenCalledOnce());
});

it('no longer asks an editor the sheet has moved on from', async () => {
  const leave = holdingEditor();
  const fade = render().renderRoute() as ReactElement<{ item: unknown }>;
  const { item } = fade.props;
  state.tap!(reminder);
  await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
  leave.mock.calls[0]![0]();
  render();
  const next = render().renderRoute() as ReactElement<{
    render: (item: unknown) => ReactElement<{ hold: unknown }>;
  }>;
  expect(next.props.render(item).props.hold).toBeUndefined();
});

// The question stays up while a Save lands, and with nothing held any more a
// second reminder opens at once.
it('goes on to the latest reminder only, however late the question is answered', async () => {
  const leave = holdingEditor();
  state.tap!(reminder);
  await vi.waitFor(() => expect(leave).toHaveBeenCalledOnce());
  leave.mockImplementation((then) => then());
  state.tap!({
    accountId: 'fixture',
    dueDate: '2026-12-27',
    kind: 'task',
    listId: 'list',
    taskId: 'milk',
  });
  await vi.waitFor(() => expect(leave).toHaveBeenCalledTimes(2));
  leave.mock.calls[0]![0]();
  render();
  expect(shownKind()).toBe('task-detail');
});
