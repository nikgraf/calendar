import { expect, it } from 'vite-plus/test';
import { noticeAfterSave, NOTIFICATIONS_BLOCKED } from './notificationNotice.ts';

const other = { asked: false, granted: true, on: true };

it('keeps saying macOS refuses notifications after a change that did not ask again', () => {
  const refused = noticeAfterSave(null, { asked: true, granted: false, on: true });
  expect(refused).toBe(NOTIFICATIONS_BLOCKED);
  expect(noticeAfterSave(refused, other)).toBe(NOTIFICATIONS_BLOCKED);
});

it('takes the refusal back once macOS allows them, or nothing notifies any more', () => {
  expect(noticeAfterSave(NOTIFICATIONS_BLOCKED, { ...other, asked: true })).toBeNull();
  expect(noticeAfterSave(NOTIFICATIONS_BLOCKED, { ...other, on: false })).toBeNull();
});

it('takes back a failure with the next save that works', () => {
  expect(noticeAfterSave('disk full', other)).toBeNull();
});
