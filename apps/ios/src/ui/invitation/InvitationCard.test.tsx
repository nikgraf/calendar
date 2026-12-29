import { APPLE_CALENDAR_ACCOUNT_ID, EventRecord, Invitation, Temporal } from '@calendar/core';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

const state = vi.hoisted(() => ({ busy: false }));
const Plain = ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>;
vi.mock('react-native', () => ({
  Pressable: ({ disabled, testID }: { readonly disabled?: boolean; readonly testID?: string }) => (
    <button aria-label={testID} disabled={disabled} type="button" />
  ),
  ScrollView: Plain,
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: Plain,
  View: Plain,
}));
vi.mock('../theme.ts', () => ({ BOX_FONT_SCALE: 1.35, useStyles: () => ({}) }));
vi.mock('../../appleCalendarClient.ts', () => ({
  canShowAppleEvent: true,
  showAppleEvent: vi.fn(),
}));
vi.mock('@calendar/app-state', () => ({
  eventStartDay: () => Temporal.PlainDate.from('2026-12-28'),
  RSVP_OPTIONS: [{ label: 'Accept', value: 'accepted' }],
  useAnswerInvitation: () => ({ answer: vi.fn(), busy: state.busy, error: null }),
}));

const { InvitationCard } = await import('./InvitationCard.tsx');
const { INITIAL_CARD } = await import('./invitationCard.ts');

const cardFor = (accountId: string): string =>
  renderToStaticMarkup(
    <InvitationCard
      days={[]}
      dispatch={() => {}}
      invitations={[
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
        }),
      ]}
      mode={INITIAL_CARD}
      onOpen={() => {}}
      onShowDay={() => {}}
      timeZone="UTC"
    />,
  );

beforeEach(() => {
  state.busy = false;
});

// The answered invitation's place is taken by the next one, of either kind.
it.each([
  ['google', 'invitation-accepted'],
  [APPLE_CALENDAR_ACCOUNT_ID, 'invitation-respond'],
])('keeps the buttons of an invitation in %s off while an answer is under way', (account, id) => {
  const button = (off: boolean) => `<button aria-label="${id}"${off ? ' disabled=""' : ''} type`;
  expect(cardFor(account)).toContain(button(false));
  state.busy = true;
  expect(cardFor(account)).toContain(button(true));
  // Its title and Show day come up where a short card's answers were.
  expect(cardFor(account)).not.toMatch(/<button(?![^>]* disabled)/);
});
