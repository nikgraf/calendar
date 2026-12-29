import { APPLE_CALENDAR_ACCOUNT_ID, APPLE_REMINDERS_ACCOUNT_ID } from '@calendar/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vite-plus/test';

const REFUSED = 'Access was not granted.';
const state = vi.hoisted(() => ({ accounts: [] as ReadonlyArray<unknown> }));
vi.mock('@calendar/app-state', async () => ({
  ...(await vi.importActual<object>('../../../packages/app-state/src/permissionCopy.ts')),
  useAccounts: () => state.accounts,
  // The last ask was refused.
  useAction: () => ({ busy: false, error: REFUSED, run: vi.fn() }),
  useBackendMutations: () => ({}),
  useCalendars: () => [],
  useLoaded: () => ({ error: null, reload: vi.fn(), value: 'denied' }),
  useTaskLists: () => [],
}));

const { AppleCalendarSection } = await import('./AppleCalendarSection.tsx');
const { RemindersSection } = await import('./RemindersSection.tsx');

describe.each([
  ['Apple Calendar', AppleCalendarSection, APPLE_CALENDAR_ACCOUNT_ID],
  ['Apple Reminders', RemindersSection, APPLE_REMINDERS_ACCOUNT_ID],
])('%s after a refusal', (_, Section, id) => {
  const drawn = (status: 'ok' | 'reauth_required') => {
    state.accounts = [{ id, provider: 'apple', status }];
    return renderToStaticMarkup(<Section />);
  };

  it('says that access was not granted', () => {
    expect(drawn('reauth_required')).toContain(REFUSED);
  });

  // A sync connects it again by itself once System Settings allows it.
  it('says so no longer once it is connected', () => {
    const html = drawn('ok');
    expect(html).toContain('Connected.');
    expect(html).not.toContain(REFUSED);
  });
});
