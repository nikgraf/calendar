import { describe, expect, it } from 'vite-plus/test';
import { formatDays } from './format.ts';
import { Temporal } from './time/temporal.ts';

const days = (first: string, last: string) =>
  formatDays(Temporal.PlainDate.from(first), Temporal.PlainDate.from(last));

describe('formatDays', () => {
  it('names the month once, and again only when it changes', () => {
    expect(days('2026-12-14', '2026-12-14')).toBe('Dec 14');
    expect(days('2026-12-14', '2026-12-16')).toBe('Dec 14 – 16');
    expect(days('2026-12-30', '2027-01-02')).toBe('Dec 30 – Jan 2');
  });
});
