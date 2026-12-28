import { describe, expect, it } from 'vite-plus/test';
import { appleCalendarStatusCopy, googleAsksCopy, remindersStatusCopy } from './permissionCopy.ts';

const PATH = 'System Settings › Privacy & Security';

describe('a permission that has to be changed in the system’s settings', () => {
  it.each(['denied', 'writeOnly'])('names the place for %s', (status) => {
    expect(appleCalendarStatusCopy(status, PATH)).toContain(`${PATH} › Calendars`);
    expect(remindersStatusCopy(status, PATH)).toContain(`${PATH} › Reminders`);
  });
});

describe('what a Google sign-in asks for', () => {
  it('names Calendar, and Tasks and Contacts only when ticked', () => {
    expect(googleAsksCopy({ contacts: true, tasks: true })).toBe('Calendar, Tasks and Contacts');
    expect(googleAsksCopy({ contacts: false, tasks: true })).toBe('Calendar and Tasks');
    expect(googleAsksCopy({ contacts: true, tasks: false })).toBe('Calendar and Contacts');
    expect(googleAsksCopy({ contacts: false, tasks: false })).toBe('Calendar');
  });
});
