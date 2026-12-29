import { isValidElement, type ReactNode } from 'react';
import { EventRecord } from '@calendar/core';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({
  busy: false,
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
}));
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
  SCOPE_OPTIONS: [],
  secondTapOver: state.secondTapOver,
  useAction: () => ({ busy: state.busy, error: null, run: state.run }),
  useAwaitingReply: () => () => true,
  useCurrentEvent: (event: EventRecord) => event,
  useEventEditorModel: () => ({
    canRsvp: true,
    error: null,
    isRecurring: false,
    joinUrl: 'https://meet.example.com/planning',
    readOnly: false,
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
  readonly onAnswer?: (response: string) => void;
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

const sheet = (): ReactNode =>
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
    onConvert: vi.fn(),
    onDeleted: vi.fn(),
    onEdit: vi.fn(),
    timeZone: 'UTC',
  });

/** Whether a button is drawn and takes a tap. */
const takesTaps = (testID: string): boolean => {
  const path = pathTo(sheet(), (props) => props.testID === testID);
  return path.length > 0 && path.every((props) => props.pointerEvents !== 'none');
};

beforeEach(() => {
  state.busy = false;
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
