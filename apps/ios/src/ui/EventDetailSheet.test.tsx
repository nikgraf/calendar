import { isValidElement, type ReactNode } from 'react';
import { EventRecord, TaskListInfo } from '@calendar/core';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  busy: false,
  convert: vi.fn(),
  readOnly: false,
  respond: vi.fn(() => Promise.resolve()),
  run: vi.fn(() => Promise.resolve()),
  secondTapOver: () => Promise.resolve(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => {},
  useEffectEvent: (callback: () => void) => callback,
  useState: <T,>(value: T) => [value, () => {}],
}));
vi.mock('react-native', () => ({
  Linking: {},
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('./theme.ts', () => ({
  BOX_FONT_SCALE: 1.35,
  useEventTint: () => ({ edge: '#000000' }),
  useStyles: () => ({}),
  useTheme: () => ({ colors: {} }),
}));
vi.mock('./GroupedList.tsx', () => ({
  Chevron: 'Chevron',
  LeadingSymbol: 'LeadingSymbol',
  Row: 'Row',
  Rows: 'Rows',
}));
vi.mock('./SeriesScope.tsx', () => ({ ScopePicker: 'ScopePicker' }));
vi.mock('../appleCalendarClient.ts', () => ({ canShowAppleEvent: true, showAppleEvent: vi.fn() }));
vi.mock('./EventEditSheet.tsx', () => ({ confirmEditorRequest: vi.fn() }));
vi.mock('./LocationMap.tsx', () => ({ LocationMap: 'LocationMap' }));
vi.mock('./invitation/AnswerButtons.tsx', () => ({
  AnswerButtons: 'AnswerButtons',
  RespondButton: 'RespondButton',
}));
vi.mock('@calendar/app-state', () => ({
  eventReadout: () => ({
    attendees: [],
    date: '2026-12-28',
    endTime: '10:00',
    isAllDay: false,
    startTime: '09:00',
    title: 'Planning',
  }),
  RSVP_OPTIONS: [],
  secondTapOver: state.secondTapOver,
  useAction: () => ({ busy: state.busy, error: null, run: state.run }),
  useAwaitingReply: () => () => true,
  useCurrentEvent: (event: EventRecord) => event,
  useEventEditorModel: () => ({
    canRsvp: true,
    error: null,
    isRecurring: false,
    joinUrl: 'https://meet.example.com/planning',
    readOnly: state.readOnly,
    respond: state.respond,
    rsvp: 'needsAction',
    scope: 'instance',
  }),
  useEventPlace: () => ({}),
  useTimeZones: () => ({ secondary: [] }),
}));

const { EventDetailSheet } = await import('./EventDetailSheet.tsx');

interface Props {
  readonly children?: ReactNode;
  readonly disabled?: boolean;
  readonly onAnswer?: (response: string) => void;
  readonly onPress?: () => void;
  readonly pointerEvents?: string;
  readonly testID?: string;
  readonly testIDPrefix?: string;
}

/** The props from the sheet down to the element `is` picks; none when it is not drawn. */
const pathTo = (node: ReactNode, is: (props: Props) => boolean): ReadonlyArray<Props> => {
  if (!isValidElement<Props>(node)) {
    return [];
  }
  if (is(node.props)) {
    return [node.props];
  }
  for (const child of [node.props.children].flat()) {
    const found = pathTo(child, is);
    if (found.length > 0) {
      return [node.props, ...found];
    }
  }
  return [];
};

const sheet = (taskLists: ReadonlyArray<TaskListInfo> = []): ReactNode =>
  EventDetailSheet({
    calendars: [],
    event: EventRecord.make({
      accountId: 'google',
      calendarId: 'work',
      endUtc: 3_600_000,
      etag: null,
      id: 'planning',
      isAllDay: false,
      startUtc: 0,
      status: 'confirmed',
      syncedAt: 0,
      syncStatus: 'synced',
      title: 'Planning',
      updatedAt: 0,
    }),
    onClose: vi.fn(),
    onConvert: state.convert,
    onDeleted: vi.fn(),
    onEdit: vi.fn(),
    taskLists,
    timeZone: 'UTC',
  });

/** Whether a button is drawn and takes a tap. */
const takesTaps = (testID: string): boolean => {
  const path = pathTo(sheet(), (props) => props.testID === testID);
  return path.length > 0 && path.every((props) => props.pointerEvents !== 'none');
};

beforeEach(() => {
  state.busy = false;
  state.readOnly = false;
  state.convert.mockClear();
});

it('waits out a double tap once an invitation is answered', () => {
  const answers = pathTo(sheet(), (props) => props.testIDPrefix === 'rsvp').at(-1);
  answers?.onAnswer?.('tentative');
  expect(state.respond).toHaveBeenCalledExactlyOnceWith('tentative');
  expect(state.run).toHaveBeenCalledExactlyOnceWith(state.secondTapOver);
});

// The second tap would join the meeting, or send another answer.
it('takes no tap below the header meanwhile', () => {
  expect(takesTaps('event-join')).toBe(true);
  state.busy = true;
  expect(takesTaps('event-join')).toBe(false);
  expect(takesTaps('event-delete')).toBe(false);
  expect(takesTaps('event-detail-close')).toBe(true);
});

const lists = [
  TaskListInfo.make({
    accountId: 'apple-reminders',
    id: 'reminders',
    isVisible: true,
    provider: 'apple',
    title: 'Reminders',
  }),
  TaskListInfo.make({
    accountId: 'google',
    id: 'tasks',
    isVisible: true,
    provider: 'google',
    title: 'Tasks',
  }),
];
it.each(['reminder', 'task'])('opens %s by name even with both kinds available', (kind) => {
  const button = pathTo(sheet(lists), (p) => p.testID === `event-convert-${kind}`).at(-1);
  expect(button?.disabled).toBe(false);
  button?.onPress?.();
  expect(state.convert).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'planning' }),
    'instance',
    kind,
  );
});
it('shows unavailable destinations without falling back and hides writes on read-only calendars', () => {
  const button = pathTo(sheet(lists.slice(1)), (p) => p.testID === 'event-convert-reminder').at(-1);
  expect(button?.disabled).toBe(true);
  button?.onPress?.();
  expect(state.convert).not.toHaveBeenCalled();
  state.readOnly = true;
  expect(pathTo(sheet(lists), (p) => p.testID?.startsWith('event-convert') === true)).toEqual([]);
  expect(takesTaps('event-delete')).toBe(false);
});
