import { describe, expect, it } from 'vite-plus/test';
import { Temporal } from '../time/temporal.ts';
import {
  MONTH_SCROLL_ROWS,
  monthAtScroll,
  monthCellChips,
  monthScrollBase,
  monthScrollFits,
  monthScrollJump,
  monthScrollRange,
  monthScrollRow,
  monthScrollWeek,
  monthScrollWindow,
} from './monthScroll.ts';

const base = monthScrollBase(Temporal.PlainDate.from('2026-12-11'));
const month = (iso: string) => Temporal.PlainYearMonth.from(iso);
const day = (iso: string) => Temporal.PlainDate.from(iso);

describe('month scroll', () => {
  it('numbers the weeks from a Monday ten years back', () => {
    expect(base.dayOfWeek).toBe(1);
    expect(base.year).toBe(2016);
    // December 2026 starts on a Tuesday: its row is the week of Nov 30.
    expect(monthScrollWeek(base, monthScrollRow(base, month('2026-12'))).toString()).toBe(
      '2026-11-30',
    );
    // A month starting on a Monday starts its own row.
    expect(monthScrollWeek(base, monthScrollRow(base, month('2026-06'))).toString()).toBe(
      '2026-06-01',
    );
  });

  it('keeps the title on a month from its first row until the next reaches the third', () => {
    const december = monthScrollRow(base, month('2026-12'));
    expect(monthAtScroll(base, december).toString()).toBe('2026-12');
    expect(monthAtScroll(base, december - 0.4).toString()).toBe('2026-12');
    // December 2026 spans five rows (Nov 30 – Jan 3): January's first full
    // week is its sixth, which reaches the third row three rows on.
    expect(monthAtScroll(base, december + 2).toString()).toBe('2026-12');
    expect(monthAtScroll(base, december + 2.4).toString()).toBe('2026-12');
    expect(monthAtScroll(base, december + 3).toString()).toBe('2027-01');
    // Upwards, November takes it back once its last week is third: the
    // week of Nov 30 counts as December's, its Thursday being Dec 3.
    expect(monthAtScroll(base, december - 2).toString()).toBe('2026-12');
    expect(monthAtScroll(base, december - 3).toString()).toBe('2026-11');
  });

  it('knows which months can lead the list', () => {
    expect(monthScrollFits(base, month('2026-12'), 6)).toBe(true);
    expect(monthScrollFits(base, month('2015-01'), 6)).toBe(false);
    expect(monthScrollFits(base, month('2037-01'), 6)).toBe(false);
    const last = monthScrollWeek(base, MONTH_SCROLL_ROWS - 1);
    expect(monthScrollFits(base, Temporal.PlainYearMonth.from(last), 1)).toBe(true);
  });

  it('loads from the month before to the second month after, in whole weeks', () => {
    const window = monthScrollWindow(month('2026-12'));
    expect(window.first.toString()).toBe('2026-10-26');
    expect(window.first.add({ days: window.days - 1 }).toString()).toBe('2027-02-28');
    expect(window.days % 7).toBe(0);
    const range = monthScrollRange(month('2026-12'), 'UTC');
    expect(range.startUtc).toBe(Date.parse('2026-10-26T00:00:00Z'));
    expect(range.endUtc).toBe(Date.parse('2027-03-01T00:00:00Z'));
  });

  it('shows every chip that fits, and beside "+N more" as many as fit with it', () => {
    const room = { fits: 5, fitsWithMore: 4 };
    expect(monthCellChips(3, room)).toEqual({ more: 0, shown: 3 });
    expect(monthCellChips(5, room)).toEqual({ more: 0, shown: 5 });
    expect(monthCellChips(8, room)).toEqual({ more: 4, shown: 4 });
    // The short "+N more" line can leave room for as many chips as before.
    expect(monthCellChips(4, { fits: 3, fitsWithMore: 3 })).toEqual({ more: 1, shown: 3 });
    expect(monthCellChips(2, { fits: 1, fitsWithMore: 0 })).toEqual({ more: 2, shown: 0 });
    expect(monthCellChips(2, { fits: 0, fitsWithMore: 0 })).toEqual({ more: 2, shown: 0 });
  });

  it('glides to a near month, lands on a far one and rebuilds past the ends', () => {
    const december = monthScrollRow(base, month('2026-12'));
    expect(monthScrollJump(base, day('2027-01-20'), 'align', december, 6)).toEqual({
      kind: 'glide',
      row: december + 4,
    });
    expect(monthScrollJump(base, day('2027-06-02'), 'align', december, 6)).toEqual({
      kind: 'land',
      row: monthScrollRow(base, month('2027-06')),
    });
    const jump = monthScrollJump(base, day('2040-03-10'), 'align', december, 6);
    expect(jump.kind).toBe('rebuild');
    if (jump.kind === 'rebuild') {
      expect(monthScrollWeek(jump.base, jump.row).toString()).toBe('2040-02-27');
      expect(monthScrollFits(jump.base, month('2040-03'), 6)).toBe(true);
    }
  });

  it('leaves a revealed day on screen where it is, and aligns its month otherwise', () => {
    const december = monthScrollRow(base, month('2026-12'));
    // Two weeks down, the screen shows Dec 14 – Jan 24 under December's title.
    const scrolled = december + 2;
    expect(monthScrollJump(base, day('2026-12-14'), 'reveal', scrolled, 6)).toEqual({
      kind: 'stay',
    });
    expect(monthScrollJump(base, day('2027-01-24'), 'reveal', scrolled, 6)).toEqual({
      kind: 'stay',
    });
    // Dec 11 is a row above: December goes back to its first week.
    expect(monthScrollJump(base, day('2026-12-11'), 'reveal', scrolled, 6)).toEqual({
      kind: 'glide',
      row: december,
    });
    // Four rows on screen: Dec 31 is in December's fifth week, so the
    // list goes as far as keeps it in view; the arrows still align.
    expect(monthScrollJump(base, day('2026-12-31'), 'reveal', december - 6, 4)).toEqual({
      kind: 'glide',
      row: december + 1,
    });
    expect(monthScrollJump(base, day('2026-12-31'), 'align', december - 6, 4)).toEqual({
      kind: 'glide',
      row: december,
    });
    // Past the list's end, the rebuilt list keeps the revealed day in view too.
    const far = monthScrollJump(base, day('2040-03-31'), 'reveal', december, 4);
    expect(far.kind).toBe('rebuild');
    if (far.kind === 'rebuild') {
      const top = monthScrollWeek(far.base, far.row);
      expect(top.toString()).toBe('2040-03-05');
      expect(top.add({ weeks: 4 }).toString() > '2040-03-31').toBe(true);
    }
    // Today and the arrows align even a month the screen shows.
    expect(monthScrollJump(base, day('2026-12-15'), 'align', scrolled, 6)).toEqual({
      kind: 'glide',
      row: december,
    });
    expect(monthScrollJump(base, day('2026-12-15'), 'alignDay', scrolled, 6)).toEqual({
      kind: 'glide',
      row: december,
    });
  });

  it('keeps today’s week in view on a screen too short for its month', () => {
    // August 2026 starts on a Saturday: six rows, the 31st alone in the last.
    const august = monthScrollRow(base, month('2026-08'));
    // Six rows on screen hold the month: its first week leads.
    expect(monthScrollJump(base, day('2026-08-31'), 'alignDay', august + 9, 6)).toEqual({
      kind: 'glide',
      row: august,
    });
    // Five rows: one row down, also from where the month already leads.
    expect(monthScrollJump(base, day('2026-08-31'), 'alignDay', august + 9, 5)).toEqual({
      kind: 'glide',
      row: august + 1,
    });
    expect(monthScrollJump(base, day('2026-08-31'), 'alignDay', august, 5)).toEqual({
      kind: 'glide',
      row: august + 1,
    });
    // The title is still August's there: its third row in view is Aug 17's.
    expect(monthAtScroll(base, august + 1).toString()).toBe('2026-08');
    // A day in a week the five rows hold leaves the first week on top.
    expect(monthScrollJump(base, day('2026-08-28'), 'alignDay', august + 9, 5)).toEqual({
      kind: 'glide',
      row: august,
    });
    // The arrows name the month, not the day: its first week leads.
    expect(monthScrollJump(base, day('2026-08-31'), 'align', august + 9, 5)).toEqual({
      kind: 'glide',
      row: august,
    });
    // Three rows: Sep 29's week is September's fifth, and with it last the
    // third row's Thursday is Oct 1, so October would take the title and
    // the list would never say so. It stops a row short, where September
    // still has the title; a revealed day does too.
    const september = monthScrollRow(base, month('2026-09'));
    for (const how of ['alignDay', 'reveal'] as const) {
      expect(monthScrollJump(base, day('2026-09-29'), how, september + 9, 3)).toEqual({
        kind: 'glide',
        row: september + 1,
      });
    }
    expect(monthAtScroll(base, september + 1).toString()).toBe('2026-09');
    expect(monthAtScroll(base, september + 2).toString()).toBe('2026-10');
    // A rebuilt list keeps the day in view too.
    const far = monthScrollJump(base, day('2040-03-31'), 'alignDay', august, 4);
    expect(far.kind).toBe('rebuild');
    if (far.kind === 'rebuild') {
      expect(monthScrollWeek(far.base, far.row).toString()).toBe('2040-03-05');
    }
  });
});
