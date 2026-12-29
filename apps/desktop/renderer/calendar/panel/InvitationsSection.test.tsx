import { APPLE_CALENDAR_ACCOUNT_ID, EventRecord, Invitation } from '@calendar/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vite-plus/test';

type Click = (click: { readonly detail: number }) => void;

const state = vi.hoisted(() => ({
  answer: vi.fn(() => Promise.resolve(true)),
  buttons: new Map<string, Click>(),
  invitations: [] as ReadonlyArray<unknown>,
}));
vi.mock('@calendar/app-state', () => ({
  RSVP_OPTIONS: [{ label: 'Accept', value: 'accepted' }],
  useAnswerInvitation: () => ({ answer: state.answer, busy: false, error: null }),
  useInvitations: () => state.invitations,
}));
vi.mock('../../ui/Button.tsx', () => ({
  Button: (props: { readonly 'data-testid': string; readonly onClick: Click }) => {
    state.buttons.set(props['data-testid'], props.onClick);
    return null;
  },
}));

const { InvitationsSection } = await import('./InvitationsSection.tsx');

const from = (accountId: string): Invitation =>
  Invitation.make({
    answerEventId: 'planning',
    event: EventRecord.make({
      accountId,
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
    overlaps: [],
    repeats: false,
  });

/** Draws the one invitation and gives its button's click. */
const buttonOf = (invitation: Invitation, testId: string): Click => {
  state.buttons.clear();
  state.invitations = [invitation];
  renderToStaticMarkup(<InvitationsSection onShow={() => {}} timeZone="UTC" />);
  return state.buttons.get(testId)!;
};

it('takes no second click of a double click as an answer: the first one brought it up', () => {
  const accept = buttonOf(from('google'), 'invitation-accepted');
  accept({ detail: 2 });
  expect(state.answer).not.toHaveBeenCalled();
  accept({ detail: 1 });
  expect(state.answer).toHaveBeenCalledTimes(1);
});

it('opens Calendar for a click of its own only', () => {
  const appleCalendarOpen = vi.fn(() => Promise.resolve(true));
  vi.stubGlobal('window', { calendarBridge: { appleCalendarOpen } });
  const open = buttonOf(from(APPLE_CALENDAR_ACCOUNT_ID), 'invitation-open-calendar');
  open({ detail: 2 });
  expect(appleCalendarOpen).not.toHaveBeenCalled();
  open({ detail: 1 });
  expect(appleCalendarOpen).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
