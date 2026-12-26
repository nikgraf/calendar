import { describe, expect, it } from 'vite-plus/test';
import type { RejectedChange } from '../backend.ts';
import {
  googleAnswer,
  rejectedDetailLines,
  rejectedHeadline,
  rejectedNoticeText,
  rejectionOutcome,
  rejectionWhy,
} from './rejectedChange.ts';

const change = (
  kind: RejectedChange['kind'],
  title?: string,
  cause: RejectedChange['cause'] = 'refused',
) => ({ cause, kind, ...(title === undefined ? {} : { title }) });

describe('rejectedHeadline', () => {
  it('names the item and what was done to it', () => {
    expect(rejectedHeadline(change('update', 'Dentist'))).toBe(
      'Google rejected your change to “Dentist”.',
    );
    expect(rejectedHeadline(change('completeTask', 'Buy milk'))).toBe(
      'Google rejected your change to “Buy milk”.',
    );
    expect(rejectedHeadline(change('create', 'Dentist'))).toBe(
      'Google rejected your new event “Dentist”.',
    );
    expect(rejectedHeadline(change('createTask', 'Buy milk'))).toBe(
      'Google rejected your new task “Buy milk”.',
    );
    expect(rejectedHeadline(change('delete', 'Dentist'))).toBe('Google did not delete “Dentist”.');
    expect(rejectedHeadline(change('move', 'Dentist'))).toBe('Google did not move “Dentist”.');
    expect(rejectedHeadline(change('reorderTask', 'Buy milk'))).toBe(
      'Google did not move “Buy milk”.',
    );
    expect(rejectedHeadline(change('rsvp', 'Dentist'))).toBe(
      'Google rejected your answer to “Dentist”.',
    );
    expect(rejectedHeadline(change('calendarColor'))).toBe(
      'Google rejected a calendar’s new color.',
    );
    expect(rejectedHeadline(change('calendarColor', 'Family'))).toBe(
      'Google rejected the new color of “Family”.',
    );
  });

  it('still reads as a sentence without a title, or with an empty one', () => {
    expect(rejectedHeadline(change('update'))).toBe('Google rejected your change to an event.');
    expect(rejectedHeadline(change('deleteTask'))).toBe('Google did not delete a task.');
    expect(rejectedHeadline(change('create'))).toBe('Google rejected a new event.');
    expect(rejectedHeadline(change('updateTask', ' '))).toBe(
      'Google rejected your change to “(no title)”.',
    );
  });

  it('does not name Google for a change that was never sent', () => {
    expect(rejectedHeadline(change('update', 'Dentist', 'unreadable'))).toBe(
      'Your change to “Dentist” could not be sent.',
    );
    expect(rejectedHeadline(change('moveTask', 'Buy milk', 'noDestination'))).toBe(
      'Your change to “Buy milk” could not be sent.',
    );
    // Google's own rule, checked before sending: still its refusal.
    expect(rejectedHeadline(change('reorderTask', 'Buy milk', 'nested'))).toBe(
      'Google did not move “Buy milk”.',
    );
  });
});

describe('a refused copy', () => {
  // A move between accounts and a conversion are queued as a new item
  // that copies an old one: the old one is back, nothing was removed.
  it('reads as a change to the item, which is back where it was', () => {
    const copy = { ...change('create', 'Dentist'), copy: true };
    expect(rejectedHeadline(copy)).toBe('Google rejected your change to “Dentist”.');
    expect(rejectionOutcome(copy)).toBe('It is back where it was.');
    expect(rejectionOutcome({ ...change('createTask', 'Buy milk'), copy: true })).toBe(
      'It is back where it was.',
    );
  });
});

describe('rejectedNoticeText', () => {
  it('names one change and counts several', () => {
    expect(rejectedNoticeText([change('update', 'Dentist')])).toBe(
      'Google rejected your change to “Dentist”.',
    );
    expect(rejectedNoticeText([change('update', 'Dentist'), change('delete', 'Lunch')])).toBe(
      'Google rejected 2 changes.',
    );
  });

  it('counts several without naming Google when one of them was never sent', () => {
    expect(
      rejectedNoticeText([change('update', 'Dentist'), change('update', 'Lunch', 'unreadable')]),
    ).toBe('2 changes could not be saved.');
  });
});

describe('rejectionOutcome', () => {
  it('says where the item is now', () => {
    expect(rejectionOutcome(change('create'))).toBe('The new event was removed.');
    expect(rejectionOutcome(change('createTask'))).toBe('The new task was removed.');
    expect(rejectionOutcome(change('delete'))).toBe('The event is back.');
    expect(rejectionOutcome(change('deleteTask'))).toBe('The task is back.');
    expect(rejectionOutcome(change('moveTask'))).toBe('It is back where it was.');
    expect(rejectionOutcome(change('update'))).toBe('It is back as Google has it.');
    expect(rejectionOutcome(change('calendarColor'))).toBe(
      'The calendar has its earlier color again.',
    );
  });
});

describe('rejectionWhy', () => {
  it('has plain words for each cause', () => {
    expect(rejectionWhy('forbidden')).toBe('Google says this account may not make this change.');
    expect(rejectionWhy('nested')).toBe('Google Tasks keeps subtasks one level deep.');
  });
});

describe('rejectedDetailLines', () => {
  const base: RejectedChange = {
    accountId: 'a',
    // 09:05 in Vienna (UTC+2 in September).
    at: Date.parse('2026-09-22T07:05:00Z'),
    calendarId: 'c',
    cause: 'refused',
    eventId: 'e',
    id: 'op',
    kind: 'update',
    title: 'Dentist',
  };

  it('lists the change, then where the item is, why, Google’s words and when', () => {
    expect(
      rejectedDetailLines(
        {
          ...base,
          detail: '400: The specified time range is empty.',
          diff: [{ after: '4:30 PM', before: '3:00 PM', label: 'Time' }],
        },
        'Europe/Vienna',
      ),
    ).toEqual([
      { after: '4:30 PM', before: '3:00 PM', label: 'Time' },
      { after: 'It is back as Google has it.', before: null, label: 'Now' },
      { after: 'Google did not accept the change as it was sent.', before: null, label: 'Why' },
      {
        after: '400: The specified time range is empty.',
        before: null,
        label: 'Google’s answer',
      },
      { after: 'Tue, Sep 22, 9:05 AM', before: null, label: 'Rejected' },
    ]);
  });

  it('leaves out what it does not have', () => {
    expect(
      rejectedDetailLines({ ...base, cause: 'nested' }, 'Europe/Vienna').map((line) => line.label),
    ).toEqual(['Now', 'Why', 'Rejected']);
  });
});

describe('googleAnswer', () => {
  it('reads the message, and the reason when it says more', () => {
    expect(
      googleAnswer(
        '{"error":{"errors":[{"reason":"forbiddenForNonOrganizer"}],"message":"Forbidden"}}',
        403,
      ),
    ).toBe('403: Forbidden (forbiddenForNonOrganizer)');
    expect(
      googleAnswer('{"error":{"code":400,"message":"The specified time range is empty."}}', 400),
    ).toBe('400: The specified time range is empty.');
    expect(googleAnswer('{"error":{"errors":[{"reason":"Gone"}],"message":"Gone"}}')).toBe('Gone');
  });

  it('shows a body it cannot read as it is, capped', () => {
    expect(googleAnswer('unexpected body', 200)).toBe('200: unexpected body');
    expect(googleAnswer('"unknown error"', 400)).toBe('400: "unknown error"');
    const long = googleAnswer('x'.repeat(500), 400);
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
  });
});
