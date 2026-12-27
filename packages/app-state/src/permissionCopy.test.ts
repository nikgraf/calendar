import { describe, expect, it } from 'vite-plus/test';
import { appleCalendarStatusCopy, remindersStatusCopy } from './permissionCopy.ts';

const PATH = 'System Settings › Privacy & Security';

describe('a permission that has to be changed in the system’s settings', () => {
  it.each(['denied', 'writeOnly'])('names the place for %s', (status) => {
    expect(appleCalendarStatusCopy(status, PATH)).toContain(`${PATH} › Calendars`);
    expect(remindersStatusCopy(status, PATH)).toContain(`${PATH} › Reminders`);
  });
});
