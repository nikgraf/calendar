import { describe, expect, it } from 'vite-plus/test';
import { timedTaskSlot } from '../taskTiming.ts';
import { Temporal } from '../time/temporal.ts';
import { layoutDayColumn, timedEventBox, wallClockMinutes } from './dayGrid.ts';

const box = (id: string, startHour: number, endHour: number) => ({
  endMinute: endHour * 60,
  id,
  startMinute: startHour * 60,
});

/** A column with room for anything: no rails, nothing overlaps. */
const ROOMY = 1000;

const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const at = (id: string, start: string, end: string, keepsColumn?: boolean) => ({
  endMinute: minute(end),
  id,
  startMinute: minute(start),
  ...(keepsColumn ? { keepsColumn } : {}),
});
const minutes = (count: number) => count / (24 * 60);

/** The day that asked for all this: sixteen items, six abreast in plain columns. */
const CROWDED = [
  at('workshops', '09:00', '15:15'),
  at('call', '09:00', '09:45'),
  at('arrival', '09:00', '09:30'),
  at('session', '09:30', '13:00'),
  at('catch-up', '10:00', '11:00'),
  at('defaults', '10:00', '11:00'),
  at('invoice', '10:30', '11:30'),
  at('ping', '11:00', '11:30'),
  at('lunch', '13:00', '14:00'),
  at('apply', '13:15', '15:15'),
  at('onsite', '14:00', '18:00'),
  at('make', '14:00', '18:00'),
  at('talk', '14:15', '15:30'),
  at('dinner', '15:00', '16:15'),
  at('planning', '15:20', '17:30'),
  at('handover', '16:30', '17:15'),
];

/** The longest event's rail in a column this wide: its kind and its width in points. */
const railWidth = (columnWidth: number) => {
  const rail = layoutDayColumn(CROWDED, columnWidth).find((entry) => entry.id === 'workshops')!;
  return [rail.kind, Math.round(rail.width * columnWidth)];
};

const byId = (placed: ReadonlyArray<{ readonly id: string }>) =>
  Object.fromEntries(placed.map((entry) => [entry.id, entry])) as Record<
    string,
    ReturnType<typeof layoutDayColumn>[number]
  >;

describe('layoutDayColumn', () => {
  it('gives a lone event the full width', () => {
    const [placed] = layoutDayColumn([box('a', 9, 10)], ROOMY);
    expect(placed).toEqual({
      clearHeight: expect.closeTo(1 / 24),
      height: expect.closeTo(1 / 24),
      id: 'a',
      kind: 'block',
      layer: 0,
      left: 0,
      top: 9 / 24,
      width: 1,
    });
  });

  it('splits two overlapping events into half-width columns', () => {
    const placed = layoutDayColumn([box('a', 9, 11), box('b', 10, 12)], ROOMY);
    expect(placed.find((entry) => entry.id === 'a')).toMatchObject({
      left: 0,
      width: 0.5,
    });
    expect(placed.find((entry) => entry.id === 'b')).toMatchObject({
      left: 0.5,
      width: 0.5,
    });
  });

  it('reuses freed columns within a cluster', () => {
    // Equal starts sort longest-first: b(9–12) takes column 0, a(9–10)
    // column 1; when a ends, c(10–11) reuses a's freed column.
    const placed = byId(
      layoutDayColumn([box('a', 9, 10), box('b', 9, 12), box('c', 10, 11)], ROOMY),
    );
    expect(placed['b']).toMatchObject({ left: 0, width: 0.5 });
    expect(placed['a']).toMatchObject({ left: 0.5, width: 0.5 });
    expect(placed['c']).toMatchObject({ left: 0.5, width: 0.5 });
  });

  it('grows a block into the free columns to its right', () => {
    // Three abreast at 9; at 10:30 only `long` is left, so `late` takes
    // the second column and the empty third.
    const placed = byId(
      layoutDayColumn(
        [
          at('long', '09:00', '12:00'),
          at('b', '09:00', '10:00'),
          at('c', '09:00', '10:00'),
          at('late', '10:30', '11:30'),
        ],
        ROOMY,
      ),
    );
    expect(placed['c']!.width).toBeCloseTo(1 / 3);
    expect(placed['late']!.left).toBeCloseTo(1 / 3);
    expect(placed['late']!.width).toBeCloseTo(2 / 3);
    // A block never grows across one that overlaps it.
    expect(placed['b']!.width).toBeCloseTo(1 / 3);
  });

  it('keeps separate clusters full width', () => {
    const placed = layoutDayColumn([box('a', 9, 10), box('b', 14, 15)], ROOMY);
    expect(placed.every((entry) => entry.width === 1)).toBe(true);
  });

  it('clips boxes to the day and drops ones outside it', () => {
    const placed = layoutDayColumn(
      [box('a', -2, 2), box('before', -2, 0), box('after', 24, 25)],
      ROOMY,
    );
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ height: 2 / 24, id: 'a', top: 0 });
  });

  it('lays a column not measured yet out in plain columns', () => {
    const placed = layoutDayColumn(CROWDED, 0);
    expect(placed.every((entry) => entry.kind === 'block' && entry.layer === 0)).toBe(true);
    expect(Math.min(...placed.map((entry) => entry.width))).toBeCloseTo(1 / 6);
  });

  describe('rails', () => {
    const busy = [
      at('long', '09:00', '13:00'),
      at('a', '10:00', '11:00'),
      at('b', '10:00', '11:00'),
      at('c', '10:00', '11:00'),
    ];

    it('moves a long event that others start inside out of the columns', () => {
      // Four abreast in 280 points is 70 each, enough. In 260 it is not:
      // the long one takes a 22-point rail and three share the rest.
      expect(layoutDayColumn(busy, 280).every((entry) => entry.kind === 'block')).toBe(true);
      const placed = byId(layoutDayColumn(busy, 260));
      expect(placed['long']).toMatchObject({ kind: 'rail', left: 0, top: 9 / 24 });
      expect(placed['long']!.width).toBeCloseTo(22 / 260);
      expect(placed['long']!.height).toBeCloseTo(4 / 24);
      expect(placed['a']!.left).toBeCloseTo(22 / 260);
      expect(placed['a']!.width).toBeCloseTo((260 - 22) / 3 / 260);
      expect(placed['c']!.left + placed['c']!.width).toBeCloseTo(1);
    });

    it('leaves a long event in its column when nothing starts inside it', () => {
      // All four start together: the long one is one of the crowd, not a
      // backdrop to it.
      const together = busy.map((entry) => ({ ...entry, startMinute: 9 * 60 }));
      expect(layoutDayColumn(together, 200).every((entry) => entry.kind === 'block')).toBe(true);
    });

    it('leaves an event shorter than two hours in its column', () => {
      const short = [at('long', '09:00', '10:59'), ...busy.slice(1)];
      expect(layoutDayColumn(short, 200).every((entry) => entry.kind === 'block')).toBe(true);
    });

    it('never moves a box that keeps its column', () => {
      const draft = [at('long', '09:00', '13:00', true), ...busy.slice(1)];
      expect(layoutDayColumn(draft, 200).every((entry) => entry.kind === 'block')).toBe(true);
    });

    it('insets only the blocks beside a rail', () => {
      const placed = byId(layoutDayColumn([...busy, at('evening', '19:00', '20:00')], 260));
      expect(placed['evening']).toMatchObject({ left: 0, width: 1 });
    });

    it('takes the longest first and stops once the columns are wide enough', () => {
      // 285 points: with two rails the morning's three columns are 80
      // wide, so the two-hour event among them stays a block.
      const placed = byId(layoutDayColumn(CROWDED, 285));
      const rails = Object.values(placed).filter((entry) => entry.kind === 'rail');
      expect(rails.map((entry) => entry.id).toSorted()).toEqual([
        'make',
        'onsite',
        'session',
        'workshops',
      ]);
      expect(placed['apply']!.kind).toBe('block');
      expect(Object.values(placed).every((entry) => entry.layer === 0)).toBe(true);
    });

    it('gives a rail the lane an ended one left', () => {
      const placed = byId(layoutDayColumn(CROWDED, 285));
      expect(placed['workshops']!.left).toBe(0);
      expect(placed['session']!.left).toBeCloseTo(22 / 285);
      // `session` ended at 13:00, so the 14:00 rails start in its lane.
      expect(placed['onsite']!.left).toBeCloseTo(22 / 285);
      expect(placed['make']!.left).toBeCloseTo(44 / 285);
    });

    it('never gives the rails more than two fifths of the column', () => {
      // 100 points hold two 15-point rails (30 of 40), not three.
      const placed = layoutDayColumn(CROWDED, 100);
      const rails = placed.filter((entry) => entry.kind === 'rail');
      expect(rails.length).toBeGreaterThan(0);
      expect(Math.max(...rails.map((entry) => entry.left + entry.width))).toBeCloseTo(30 / 100);
    });

    it('narrows the rails with the column, down to stripes without words', () => {
      expect(railWidth(200)).toEqual(['rail', 22]);
      expect(railWidth(199)).toEqual(['rail', 15]);
      expect(railWidth(80)).toEqual(['rail', 15]);
      expect(railWidth(79)).toEqual(['stripe', 6]);
      expect(railWidth(48)).toEqual(['stripe', 6]);
    });
  });

  describe('overlap', () => {
    // No event here is long enough for a rail, and 100 points are too few
    // for two columns.
    const stack = [
      at('first', '09:00', '10:50'),
      at('twin', '09:10', '10:00'),
      at('later', '09:40', '11:30'),
      at('last', '10:30', '11:00'),
    ];

    it('shares the width between events that start within half an hour', () => {
      const placed = byId(layoutDayColumn(stack, 100));
      expect(placed['first']).toMatchObject({ layer: 0, left: 0, width: 0.5 });
      expect(placed['twin']).toMatchObject({ layer: 0, left: 0.5, width: 0.5 });
    });

    it('lays a later event over the earlier ones, a step in', () => {
      const placed = byId(layoutDayColumn(stack, 100));
      expect(placed['later']!.layer).toBe(1);
      expect(placed['later']!.left).toBeCloseTo(8 / 100);
      expect(placed['later']!.left + placed['later']!.width).toBeCloseTo(1);
      expect(placed['last']!.layer).toBe(2);
      expect(placed['last']!.left).toBeCloseTo(16 / 100);
    });

    it('says how much of a covered block stays clear', () => {
      const placed = byId(layoutDayColumn(stack, 100));
      // `later` starts 40 minutes into `first` and 30 into `twin`.
      expect(placed['first']!.clearHeight).toBeCloseTo(minutes(40));
      expect(placed['twin']!.clearHeight).toBeCloseTo(minutes(30));
      expect(placed['later']!.clearHeight).toBeCloseTo(minutes(50));
      expect(placed['last']!.clearHeight).toBeCloseTo(placed['last']!.height);
    });

    it('returns the boxes in paint order', () => {
      const layers = layoutDayColumn(stack, 100).map((entry) => entry.layer);
      expect(layers).toEqual([0, 0, 1, 2]);
      const crowded = layoutDayColumn(CROWDED, 140);
      const firstBlock = crowded.findIndex((entry) => entry.kind === 'block');
      expect(crowded.slice(0, firstBlock).every((entry) => entry.kind === 'rail')).toBe(true);
      expect(crowded.slice(firstBlock).every((entry) => entry.kind === 'block')).toBe(true);
    });

    it('stops indenting at half the room', () => {
      // A new event every half hour, each lying over all before it.
      const ladder = Array.from({ length: 12 }, (_, index) => ({
        endMinute: 9 * 60 + index * 30 + 110,
        id: String(index),
        startMinute: 9 * 60 + index * 30,
      }));
      const placed = layoutDayColumn(ladder, 60);
      expect(Math.max(...placed.map((entry) => entry.left))).toBeCloseTo(0.5);
      expect(Math.min(...placed.map((entry) => entry.width))).toBeCloseTo(0.5);
    });

    it('keeps columns where they are still wide enough', () => {
      // 140 points: the afternoon's three columns cannot fit beside the
      // rails and stack; the block alone at 16:30 has the room to itself.
      const placed = byId(layoutDayColumn(CROWDED, 140));
      expect(placed['apply']!.layer).toBe(0);
      expect(placed['talk']!.layer).toBe(1);
      expect(placed['dinner']!.layer).toBe(2);
      expect(placed['handover']).toMatchObject({ layer: 0 });
      expect(placed['handover']!.left + placed['handover']!.width).toBeCloseTo(1);
    });
  });

  it.each([48, 90, 140, 170, 285, 340, 900])(
    'draws every box once and none over another it should sit beside, at %i points',
    (columnWidth) => {
      const placed = layoutDayColumn(CROWDED, columnWidth);
      expect(placed.map((entry) => entry.id).toSorted()).toEqual(
        CROWDED.map((entry) => entry.id).toSorted(),
      );
      for (const [index, entry] of placed.entries()) {
        expect(entry.left).toBeGreaterThanOrEqual(0);
        expect(entry.left + entry.width).toBeLessThanOrEqual(1 + 1e-9);
        for (const other of placed.slice(index + 1)) {
          const sameTime =
            entry.top < other.top + other.height - 1e-9 &&
            other.top < entry.top + entry.height - 1e-9;
          const apart =
            entry.left + entry.width <= other.left + 1e-9 ||
            other.left + other.width <= entry.left + 1e-9;
          if (!sameTime || apart) {
            continue;
          }
          // Only a later layer may cover, and only below the head it left clear.
          expect(other.layer).toBeGreaterThan(entry.layer);
          expect(other.top).toBeGreaterThanOrEqual(entry.top + entry.clearHeight - 1e-9);
        }
      }
    },
  );

  it.each(['2026-03-29', '2026-10-25'])(
    'separates an event from reminders during it on %s',
    (dueDate) => {
      const timeZone = 'Europe/Vienna';
      const epoch = (time: string) =>
        Temporal.PlainDateTime.from(`${dueDate}T${time}`).toZonedDateTime(timeZone)
          .epochMilliseconds;
      const placed = layoutDayColumn(
        [
          ...['09:15', '09:30', '09:45'].map((dueTime) => ({
            ...timedTaskSlot({ dueDate, dueTime })!,
            id: dueTime,
          })),
          timedEventBox(
            { endUtc: epoch('10:00'), startUtc: epoch('09:00') },
            'event',
            Temporal.PlainDate.from(dueDate),
            timeZone,
          ),
        ],
        ROOMY,
      );

      // The event sits beside its hour label even on a 23/25-hour day.
      const positionedEvent = placed.find((entry) => entry.id === 'event')!;
      expect(positionedEvent.top).toBeCloseTo(9 / 24);
      expect(positionedEvent.height).toBeCloseTo(1 / 24);
      expect(placed).toHaveLength(4);
      expect(placed.every((entry) => entry.width < 1)).toBe(true);

      for (const [index, entry] of placed.entries()) {
        for (const other of placed.slice(index + 1)) {
          if (entry.top < other.top + other.height && other.top < entry.top + entry.height) {
            expect(
              entry.left + entry.width <= other.left || other.left + other.width <= entry.left,
            ).toBe(true);
          }
        }
      }
    },
  );
});

describe('timedEventBox', () => {
  const timeZone = 'Europe/Vienna';
  const day = Temporal.PlainDate.from('2026-03-28');
  const epoch = (iso: string) =>
    Temporal.PlainDateTime.from(iso).toZonedDateTime(timeZone).epochMilliseconds;

  it('places an event by its wall-clock minutes', () => {
    expect(
      timedEventBox(
        { endUtc: epoch('2026-03-28T10:30'), startUtc: epoch('2026-03-28T09:15') },
        'a',
        day,
        timeZone,
      ),
    ).toEqual({ endMinute: 10 * 60 + 30, id: 'a', startMinute: 9 * 60 + 15 });
  });

  it('clips a multi-day event to the column', () => {
    expect(
      timedEventBox(
        { endUtc: epoch('2026-03-29T02:00'), startUtc: epoch('2026-03-27T22:00') },
        'a',
        day,
        timeZone,
      ),
    ).toEqual({ endMinute: 24 * 60, id: 'a', startMinute: 0 });
  });

  it('draws the hours across spring-forward at their labels', () => {
    // 01:30–03:30 is one elapsed hour, but spans two rows of the 24-hour grid.
    const springDay = Temporal.PlainDate.from('2026-03-29');
    expect(
      timedEventBox(
        { endUtc: epoch('2026-03-29T03:30'), startUtc: epoch('2026-03-29T01:30') },
        'a',
        springDay,
        timeZone,
      ),
    ).toEqual({ endMinute: 3 * 60 + 30, id: 'a', startMinute: 60 + 30 });
  });

  it('never ends before it starts inside the fall-back repeated hour', () => {
    // 02:45 (summer time) to 02:15 (winter time) is 30 elapsed minutes.
    const fallDay = Temporal.PlainDate.from('2026-10-25');
    const startUtc = Temporal.ZonedDateTime.from(
      '2026-10-25T02:45:00+02:00[Europe/Vienna]',
    ).epochMilliseconds;
    const box = timedEventBox(
      { endUtc: startUtc + 30 * 60 * 1000, startUtc },
      'a',
      fallDay,
      timeZone,
    );
    expect(box).toEqual({ endMinute: 2 * 60 + 45, id: 'a', startMinute: 2 * 60 + 45 });
  });
});

describe('wallClockMinutes', () => {
  it('reads the local minute on a 23-hour day', () => {
    const nine = Temporal.ZonedDateTime.from('2026-03-29T09:15:00+02:00[Europe/Vienna]');
    expect(wallClockMinutes(nine.epochMilliseconds, 'Europe/Vienna')).toBe(9 * 60 + 15);
  });
});
