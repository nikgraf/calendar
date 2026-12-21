import { describe, expect, it } from 'vite-plus/test';
import { clockTimeParts, formatClockTime, formatDays } from './format.ts';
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

const at = (iso: string): number => Temporal.Instant.from(iso).epochMilliseconds;

describe('clockTimeParts', () => {
  it('splits the time from its period, in the given zone', () => {
    expect(clockTimeParts(at('2026-12-17T08:05:00Z'), 'Europe/Vienna')).toEqual({
      period: 'AM',
      time: '9:05',
    });
    expect(clockTimeParts(at('2026-12-17T08:05:00Z'), 'Asia/Tokyo')).toEqual({
      period: 'PM',
      time: '5:05',
    });
  });

  it('gives noon and midnight their twelve', () => {
    expect(clockTimeParts(at('2026-12-17T12:00:00Z'), 'Etc/UTC')).toEqual({
      period: 'PM',
      time: '12:00',
    });
    expect(clockTimeParts(at('2026-12-17T00:00:00Z'), 'Etc/UTC')).toEqual({
      period: 'AM',
      time: '12:00',
    });
  });

  it('holds exactly what formatClockTime prints', () => {
    const ms = at('2026-12-17T21:40:00Z');
    const { period, time } = clockTimeParts(ms, 'America/New_York');
    expect(formatClockTime(ms, 'America/New_York').replace(/\s/u, ' ')).toBe(`${time} ${period}`);
  });
});
