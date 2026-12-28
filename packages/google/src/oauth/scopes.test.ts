import { describe, expect, it } from 'vite-plus/test';
import {
  CALENDAR_SCOPE,
  CONTACTS_SCOPES,
  GOOGLE_SCOPES,
  googleScopes,
  grantsCalendarManagement,
  grantsContacts,
  TASKS_SCOPE,
} from './scopes.ts';

describe('googleScopes', () => {
  it('asks for everything with tasks, and the same list minus the tasks scope without', () => {
    expect(googleScopes({ contacts: true, tasks: true })).toEqual(GOOGLE_SCOPES);
    const withoutTasks = googleScopes({ contacts: true, tasks: false });
    expect(withoutTasks).not.toContain(TASKS_SCOPE);
    expect(withoutTasks).toEqual(GOOGLE_SCOPES.filter((scope) => scope !== TASKS_SCOPE));
    // Calendar and contacts stay: only the tasks box moved.
    expect(withoutTasks).toContain(CALENDAR_SCOPE);
    expect(grantsContacts(withoutTasks)).toBe(true);
    expect(grantsCalendarManagement(withoutTasks)).toBe(true);
  });

  it('leaves both contacts scopes out without contacts, and nothing else', () => {
    const withoutContacts = googleScopes({ contacts: false, tasks: true });
    expect(withoutContacts).toEqual(
      GOOGLE_SCOPES.filter((scope) => !CONTACTS_SCOPES.includes(scope)),
    );
    expect(grantsContacts(withoutContacts)).toBe(false);
    expect(withoutContacts).toContain(TASKS_SCOPE);
    expect(grantsCalendarManagement(withoutContacts)).toBe(true);
    // Neither box ticked: the profile and the calendar.
    expect(googleScopes({ contacts: false, tasks: false })).toEqual([
      'openid',
      'email',
      'profile',
      CALENDAR_SCOPE,
    ]);
  });

  it('sends an account signed in with the scopes of before to sign in again', () => {
    expect(
      grantsCalendarManagement([
        'https://www.googleapis.com/auth/calendar.readonly',
        'https://www.googleapis.com/auth/calendar.events',
        'https://www.googleapis.com/auth/calendar.app.created',
      ]),
    ).toBe(false);
  });

  it('keeps the full list the fixtures and the live wire sign in with', () => {
    expect(GOOGLE_SCOPES).toContain(TASKS_SCOPE);
    for (const scope of CONTACTS_SCOPES) {
      expect(GOOGLE_SCOPES).toContain(scope);
    }
  });
});
