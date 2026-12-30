import { describe, expect, it } from 'vite-plus/test';
import { timedTaskSlot } from '../taskTiming.ts';
import { dayRange } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';
import { heldHeadPin, layoutDayColumn, timedEventBox, wallClockMinutes } from './dayGrid.ts';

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

/** An event the user declined. */
const declined = (id: string, start: string, end: string) => ({
  ...at(id, start, end),
  yields: true,
});

/** Where an event is drawn in a column: its left edge and its width, in points. */
const points = (
  placed: ReturnType<typeof layoutDayColumn>,
  id: string,
  columnWidth: number,
): ReadonlyArray<number> => {
  const entry = byId(placed)[id]!;
  return [Math.round(entry.left * columnWidth), Math.round(entry.width * columnWidth)];
};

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
      // the long one takes a 15-point rail and three share the rest.
      expect(layoutDayColumn(busy, 280).every((entry) => entry.kind === 'block')).toBe(true);
      const placed = byId(layoutDayColumn(busy, 260));
      expect(placed['long']).toMatchObject({ kind: 'rail', left: 0, top: 9 / 24 });
      expect(placed['long']!.width).toBeCloseTo(15 / 260);
      expect(placed['long']!.height).toBeCloseTo(4 / 24);
      expect(placed['a']!.left).toBeCloseTo(15 / 260);
      expect(placed['a']!.width).toBeCloseTo((260 - 15) / 3 / 260);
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
      // 285 points: with two rails the morning's three columns are 85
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
      expect(placed['session']!.left).toBeCloseTo(15 / 285);
      // `session` ended at 13:00, so the 14:00 rails start in its lane.
      expect(placed['onsite']!.left).toBeCloseTo(15 / 285);
      expect(placed['make']!.left).toBeCloseTo(30 / 285);
    });

    it('draws every lane thinner when the day has more long events than fit', () => {
      // 199 points hold the day's four lanes at 15 (60 of 79). 140 hold
      // three (45 of 56), so all four are 8 wide and every long event fits.
      expect(railWidth(199)).toEqual(['rail', 15]);
      const placed = layoutDayColumn(CROWDED, 140);
      const rails = placed.filter((entry) => entry.kind === 'rail');
      expect(rails.map((entry) => entry.id).toSorted()).toEqual([
        'apply',
        'make',
        'onsite',
        'planning',
        'session',
        'workshops',
      ]);
      expect(rails.every((entry) => Math.abs(entry.width - 8 / 140) < 1e-9)).toBe(true);
      expect(Math.max(...rails.map((entry) => entry.left + entry.width))).toBeCloseTo(32 / 140);
    });

    it('never gives the rails more than two fifths of the column', () => {
      // Eight long events at once, each with the short one starting inside
      // it: 100 points hold five thin lanes (40 of 40), not eight.
      const long = Array.from({ length: 8 }, (_, index) => ({
        endMinute: 15 * 60,
        id: `long-${index}`,
        startMinute: 9 * 60 + index * 5,
      }));
      const placed = layoutDayColumn([...long, at('short', '10:00', '10:30')], 100);
      const rails = placed.filter((entry) => entry.kind === 'rail');
      expect(rails).toHaveLength(5);
      expect(Math.max(...rails.map((entry) => entry.left + entry.width))).toBeCloseTo(40 / 100);
    });

    it('follows the column down to stripes without words', () => {
      expect(railWidth(200)).toEqual(['rail', 15]);
      expect(railWidth(80)).toEqual(['rail', 8]);
      expect(railWidth(79)).toEqual(['stripe', 6]);
      expect(railWidth(48)).toEqual(['stripe', 6]);
    });

    it('returns the rails in the order they start', () => {
      const rails = layoutDayColumn(CROWDED, 140).filter((entry) => entry.kind === 'rail');
      expect(rails.map((entry) => entry.top)).toEqual(rails.map((entry) => entry.top).toSorted());
    });
  });

  describe('heads', () => {
    // A long event with one thing inside it in the morning, and a second
    // long event that starts while lunch runs.
    const day = [
      at('offsite', '09:00', '17:00'),
      at('kickoff', '09:30', '10:15'),
      at('lunch', '12:30', '13:30'),
      at('on-call', '13:00', '18:00'),
      at('critique', '14:00', '15:30'),
      at('hiring', '14:30', '15:00'),
    ];

    it("starts a rail with a block as long as asked, from its lane to the column's edge", () => {
      const placed = byId(layoutDayColumn(day, 104, 45));
      expect(placed['offsite']).toMatchObject({ kind: 'rail', left: 0 });
      const head = placed['offsite']!.head!;
      expect(head).toMatchObject({ joined: true, layer: 0, left: 0 });
      expect(head.width).toBeCloseTo(1);
      expect(head.height).toBeCloseTo(minutes(45));
    });

    it('says how much of a head stays clear of what starts while it runs', () => {
      const placed = byId(layoutDayColumn(day, 104, 45));
      // `kickoff` starts half an hour in and lies over the rest.
      expect(placed['kickoff']!.layer).toBe(1);
      expect(placed['offsite']!.head!.clearHeight).toBeCloseTo(minutes(30));
      expect(placed['on-call']!.head!.clearHeight).toBeCloseTo(minutes(45));
    });

    it('lays a head over a block that started earlier, back to its own lane', () => {
      const placed = byId(layoutDayColumn(day, 104, 45));
      const rail = placed['on-call']!;
      expect(rail.left).toBeCloseTo(15 / 104);
      expect(rail.head).toMatchObject({ joined: true, layer: placed['lunch']!.layer + 1 });
      expect(rail.head!.left).toBeCloseTo(rail.left);
      expect(rail.head!.left + rail.head!.width).toBeCloseTo(1);
      expect(placed['lunch']!.clearHeight).toBeCloseTo(minutes(30));
    });

    it('puts a head first in the row it shares', () => {
      const placed = byId(layoutDayColumn(CROWDED, 178, 45));
      const head = placed['workshops']!.head!;
      // `call` and `arrival` start with it: three abreast, the head leftmost.
      expect(head).toMatchObject({ joined: true, left: 0 });
      expect(head.left + head.width).toBeCloseTo(placed['call']!.left);
      expect(placed['call']!.left + placed['call']!.width).toBeCloseTo(placed['arrival']!.left);
    });

    it('joins only the innermost of two rails that start together', () => {
      const placed = byId(layoutDayColumn(CROWDED, 178, 45));
      // `make` has the lane next to the blocks: its head reaches it.
      expect(placed['make']!.left).toBeGreaterThan(placed['onsite']!.left);
      expect(placed['make']!.head).toMatchObject({ joined: true });
      expect(placed['make']!.head!.left).toBeCloseTo(placed['make']!.left);
      expect(placed['onsite']!.head).toMatchObject({ joined: false });
      expect(placed['onsite']!.head!.left).toBeCloseTo(
        placed['make']!.head!.left + placed['make']!.head!.width,
      );
    });

    it('joins the head of the rail that starts first, whatever its lane', () => {
      // `offsite` has the outer lane and starts a quarter of an hour before
      // `workshop`: its head is at its line from 9:00, not pushed to the
      // right by a head that is not there yet.
      const placed = byId(
        layoutDayColumn(
          [
            at('offsite', '09:00', '17:00'),
            at('workshop', '09:15', '12:00'),
            at('meeting', '10:00', '11:00'),
          ],
          89,
          45,
        ),
      );
      expect(placed['offsite']!.left).toBe(0);
      expect(placed['workshop']!.left).toBeGreaterThan(0);
      expect(placed['offsite']!.head).toMatchObject({ joined: true, left: 0 });
      expect(placed['workshop']!.head).toMatchObject({ joined: false });
      expect(placed['workshop']!.head!.left).toBeCloseTo(
        placed['offsite']!.head!.left + placed['offsite']!.head!.width,
      );
    });

    it('gives no head when none is asked for, and none to a stripe', () => {
      expect(layoutDayColumn(day, 104).every((entry) => entry.head === undefined)).toBe(true);
      const stripes = layoutDayColumn(day, 60, 45);
      expect(stripes.some((entry) => entry.kind === 'stripe')).toBe(true);
      expect(stripes.every((entry) => entry.head === undefined)).toBe(true);
    });

    it('never makes a head longer than its event', () => {
      const placed = byId(layoutDayColumn(day, 104, 600));
      expect(placed['offsite']!.head!.height).toBeCloseTo(placed['offsite']!.height);
    });

    it('tells a head which rails it is held under: those that start before it', () => {
      const placed = byId(layoutDayColumn(day, 104, 45));
      expect(placed['offsite']!.head).toMatchObject({ earlierEnds: [], rank: 0 });
      const later = placed['on-call']!.head!;
      // Held under the offsite's head, which has left an hour before this
      // one does: the two never meet, so no rank under it.
      expect(later.rank).toBe(0);
      expect(later.earlierEnds).toHaveLength(1);
      expect(later.earlierEnds[0]).toBeCloseTo(minutes(17 * 60));
    });

    it("lists every earlier rail's end for a head, and ranks it under none that ends well before it", () => {
      // `night` is over when `trip` starts, `party` still runs, and each
      // ends hours before the next one does.
      const placed = byId(
        layoutDayColumn(
          [
            at('night', '08:00', '11:00'),
            at('breakfast', '09:00', '09:30'),
            at('party', '10:00', '16:00'),
            at('trip', '12:00', '18:00'),
            at('flight', '13:00', '13:30'),
            at('later', '19:00', '21:00'),
            at('dinner', '19:30', '20:00'),
            at('call', '19:45', '20:15'),
          ],
          104,
          45,
        ),
      );
      expect(['night', 'party', 'trip'].map((id) => placed[id]!.head!.rank)).toEqual([0, 0, 0]);
      expect(placed['trip']!.head!.earlierEnds.map((end) => Math.round(end * 24))).toEqual([
        11, 16,
      ]);
      // Nothing runs where `later` starts; the day's earlier ends are still listed.
      expect(placed['later']!.head!.rank).toBe(0);
      expect(placed['later']!.head!.earlierEnds).toHaveLength(3);
    });

    it('ranks a head only under the rails whose head it can slide under, however long the chain', () => {
      // Six long events, each starting while the last still runs, never
      // more than two at once; a short one inside each makes it a rail.
      const chain = [
        ['a', '06:00', '09:00'],
        ['b', '08:00', '11:00'],
        ['c', '10:00', '13:00'],
        ['d', '12:00', '15:00'],
        ['e', '14:00', '18:00'],
        ['f', '15:00', '17:00'],
      ] as const;
      const placed = byId(
        layoutDayColumn(
          chain.flatMap(([id, start, end]) => [
            at(id, start, end),
            at(`${id}-inside`, `${start.slice(0, 2)}:30`, `${start.slice(0, 2)}:50`),
          ]),
          89,
          45,
        ),
      );
      // Each of the first five ends after the one before it: its head never
      // meets that one's, which has left by then.
      expect(['a', 'b', 'c', 'd', 'e'].map((id) => placed[id]!.head!.rank)).toEqual([
        0, 0, 0, 0, 0,
      ]);
      // `f` ends while `e` runs on: its head leaves under `e`'s.
      expect(placed['f']!.head!.rank).toBe(1);
    });

    it('ranks a head under one that leaves less than a head before it', () => {
      // `first` ends half an hour before `second`: both heads are on their
      // way out together, the second one's top under the first one's foot.
      const placed = byId(
        layoutDayColumn(
          [
            at('first', '08:00', '12:00'),
            at('inside', '08:30', '09:00'),
            at('second', '09:00', '12:30'),
            at('also', '09:30', '10:00'),
          ],
          89,
          45,
        ),
      );
      expect(placed['first']!.head!.rank).toBe(0);
      expect(placed['second']!.head!.rank).toBe(1);
    });

    it('keeps every block where it was drawn once', () => {
      const placed = layoutDayColumn(day, 104, 45);
      expect(placed.map((entry) => entry.id).toSorted()).toEqual(
        day.map((entry) => entry.id).toSorted(),
      );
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
      // 140 points: the morning's blocks cannot fit beside the rails and
      // stack; the block alone at 16:30 has the room to itself.
      const placed = byId(layoutDayColumn(CROWDED, 140));
      expect(placed['catch-up']!.layer).toBe(0);
      expect(placed['invoice']!.layer).toBe(1);
      expect(placed['ping']!.layer).toBe(2);
      expect(placed['handover']).toMatchObject({ layer: 0 });
      expect(placed['handover']!.left + placed['handover']!.width).toBeCloseTo(1);
    });
  });

  it.each([48, 90, 140, 170, 285, 340, 900])(
    'draws every box once and none over another it should sit beside, at %i points',
    (columnWidth) => {
      const laid = layoutDayColumn(CROWDED, columnWidth, 45);
      expect(laid.map((entry) => entry.id).toSorted()).toEqual(
        CROWDED.map((entry) => entry.id).toSorted(),
      );
      // The blocks and the rails' heads: a head is a block among them, and
      // only it may lie over a rail's line.
      const placed = laid.flatMap((entry) =>
        entry.kind === 'block' ? [entry] : entry.head ? [{ ...entry, ...entry.head }] : [],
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
          const [lower, upper] = entry.layer < other.layer ? [entry, other] : [other, entry];
          expect(upper.layer).toBeGreaterThan(lower.layer);
          expect(upper.top).toBeGreaterThanOrEqual(lower.top + lower.clearHeight - 1e-9);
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
            dayRange(Temporal.PlainDate.from(dueDate), timeZone),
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

  describe('the slim column', () => {
    /** An iPhone's day, the Mac's week in a wide window, its default window, an iPhone's week. */
    const PHONE_DAY = 340;
    const MAC_WEEK = 140;
    const MAC_WEEK_NARROW = 89;
    const PHONE_WEEK = 48;
    it('leaves a declined event with the time to itself a full block', () => {
      const [placed] = layoutDayColumn([declined('talk', '09:30', '10:50')], PHONE_DAY);
      expect(placed).toMatchObject({ kind: 'block', left: 0, width: 1 });
      expect(placed?.slim).toBeUndefined();
    });

    it('lays declined events that only meet each other out like any others', () => {
      const placed = byId(
        layoutDayColumn(
          [declined('a', '09:00', '10:00'), declined('b', '09:30', '10:30')],
          PHONE_DAY,
        ),
      );
      expect(placed.a).toMatchObject({ kind: 'block', left: 0, width: 0.5 });
      expect(placed.b).toMatchObject({ kind: 'block', left: 0.5, width: 0.5 });
      expect(placed.a?.slim).toBeUndefined();
    });

    it('gives a declined event three tenths at the right edge, whichever of the two starts first', () => {
      for (const day of [
        [declined('budget', '12:00', '13:00'), at('lunch', '12:30', '13:30')],
        [at('lunch', '12:00', '13:00'), declined('budget', '12:30', '13:30')],
        [at('lunch', '12:00', '13:00'), declined('budget', '12:00', '13:00')],
      ]) {
        const placed = layoutDayColumn(day, PHONE_DAY);
        expect(points(placed, 'lunch', PHONE_DAY)).toEqual([0, 238]);
        expect(points(placed, 'budget', PHONE_DAY)).toEqual([238, 102]);
        expect(byId(placed).budget).toMatchObject({ kind: 'block', layer: 0, slim: true });
        expect(byId(placed).lunch?.slim).toBeUndefined();
      }
    });

    it('never makes the slim column narrower than a short word', () => {
      const placed = layoutDayColumn(
        [declined('budget', '12:00', '13:00'), at('lunch', '12:30', '13:30')],
        MAC_WEEK,
      );
      expect(points(placed, 'lunch', MAC_WEEK)).toEqual([0, 92]);
      expect(points(placed, 'budget', MAC_WEEK)).toEqual([92, 48]);
    });

    it('lays a declined event that starts first under the other, where a slim column would leave no title', () => {
      for (const columnWidth of [115, MAC_WEEK_NARROW, PHONE_WEEK]) {
        const placed = layoutDayColumn(
          [declined('budget', '12:00', '13:00'), at('lunch', '12:30', '13:30')],
          columnWidth,
          45,
        );
        // The whole width, and its title in the half hour it has to itself.
        expect(byId(placed).budget).toMatchObject({ kind: 'block', layer: 0, left: 0, width: 1 });
        expect(byId(placed).budget?.clearHeight).toBeCloseTo(minutes(30));
        expect(byId(placed).budget?.slim).toBeUndefined();
        // The other lies over it and leaves 12 points of it at the right edge.
        expect(byId(placed).lunch).toMatchObject({ kind: 'block', layer: 1 });
        expect(points(placed, 'lunch', columnWidth)).toEqual([0, columnWidth - 12]);
      }
      const fits = layoutDayColumn(
        [declined('budget', '12:00', '13:00'), at('lunch', '12:30', '13:30')],
        116,
      );
      expect(byId(fits).budget).toMatchObject({ kind: 'block', slim: true });
    });

    it('draws it as a sliver at the right edge where the other would cover its title', () => {
      for (const day of [
        // The other starts with it, before it, or within the half hour a title needs.
        [at('lunch', '12:00', '13:00'), declined('budget', '12:00', '13:00')],
        [at('lunch', '12:00', '13:00'), declined('budget', '12:30', '13:30')],
        [declined('budget', '12:00', '13:00'), at('lunch', '12:15', '13:15')],
      ]) {
        for (const columnWidth of [MAC_WEEK_NARROW, PHONE_WEEK]) {
          const placed = layoutDayColumn(day, columnWidth, 45);
          expect(byId(placed).budget).toMatchObject({ kind: 'sliver', layer: 0 });
          expect(byId(placed).budget?.head).toBeUndefined();
          expect(byId(placed).budget?.slim).toBeUndefined();
          expect(points(placed, 'budget', columnWidth)).toEqual([columnWidth - 12, 12]);
          expect(byId(placed).lunch).toMatchObject({ kind: 'block', layer: 0 });
          expect(points(placed, 'lunch', columnWidth)).toEqual([0, columnWidth - 12]);
        }
      }
    });

    it('lets a declined event that lies under show again once the other is over', () => {
      const placed = layoutDayColumn(
        [
          declined('fair', '09:00', '13:00'),
          at('review', '10:00', '11:00'),
          at('one-on-one', '11:30', '12:00'),
          at('later', '14:00', '15:00'),
        ],
        PHONE_WEEK,
      );
      expect(byId(placed).fair).toMatchObject({ kind: 'block', layer: 0, left: 0, width: 1 });
      expect(byId(placed).fair?.clearHeight).toBeCloseTo(minutes(60));
      for (const id of ['review', 'one-on-one']) {
        expect(byId(placed)[id]).toMatchObject({ kind: 'block', layer: 1 });
        expect(points(placed, id, PHONE_WEEK)).toEqual([0, 36]);
      }
      // Nothing declined runs beside it: it lies on the column.
      expect(byId(placed).later).toMatchObject({ layer: 0, left: 0, width: 1 });
    });

    it('starts a declined event that lies under at the rails', () => {
      const placed = layoutDayColumn(
        [
          at('conference', '09:00', '17:00'),
          at('a', '10:00', '11:00'),
          at('b', '10:00', '11:00'),
          declined('fair', '08:00', '12:00'),
        ],
        MAC_WEEK_NARROW,
        45,
      );
      expect(byId(placed).conference).toMatchObject({ kind: 'rail' });
      // The conference's lane is 15 points; its head starts an hour into the fair.
      expect(byId(placed).fair).toMatchObject({ kind: 'block', layer: 0 });
      expect(points(placed, 'fair', MAC_WEEK_NARROW)).toEqual([15, 74]);
      expect(byId(placed).fair?.clearHeight).toBeCloseTo(minutes(60));
      expect(byId(placed).conference?.head?.layer).toBeGreaterThan(0);
      for (const id of ['a', 'b']) {
        expect(byId(placed)[id]?.layer).toBeGreaterThan(0);
        const entry = byId(placed)[id]!;
        expect((entry.left + entry.width) * MAC_WEEK_NARROW).toBeLessThanOrEqual(77 + 1e-6);
      }
    });

    it('shares the slim column between declined events that run together, as slivers once a share holds no word', () => {
      const day = [
        at('workshop', '14:00', '15:00'),
        declined('demo', '14:00', '15:00'),
        declined('review', '14:00', '15:00'),
      ];
      const wide = layoutDayColumn(day, PHONE_DAY);
      expect(points(wide, 'workshop', PHONE_DAY)).toEqual([0, 238]);
      expect(points(wide, 'demo', PHONE_DAY)).toEqual([238, 51]);
      expect(points(wide, 'review', PHONE_DAY)).toEqual([289, 51]);

      const narrow = layoutDayColumn(day, MAC_WEEK);
      expect(points(narrow, 'workshop', MAC_WEEK)).toEqual([0, 116]);
      expect(byId(narrow).demo).toMatchObject({ kind: 'sliver' });
      expect(points(narrow, 'demo', MAC_WEEK)).toEqual([116, 12]);
      expect(points(narrow, 'review', MAC_WEEK)).toEqual([128, 12]);

      // Together they take at most four tenths of the column.
      const phone = byId(layoutDayColumn(day, PHONE_WEEK));
      expect(phone.workshop?.width).toBeCloseTo(0.6);
      expect(phone.demo?.left).toBeCloseTo(0.6);
      expect(phone.demo?.width).toBeCloseTo(0.2);
      expect(phone.review?.left).toBeCloseTo(0.8);
    });

    it('lets a sliver grow into the room a declined event beside it has left', () => {
      const placed = layoutDayColumn(
        [
          at('workshop', '09:00', '12:00'),
          declined('a', '09:00', '12:00'),
          declined('b', '09:00', '10:00'),
          declined('c', '09:00', '10:00'),
          declined('d', '10:00', '12:00'),
        ],
        MAC_WEEK,
      );
      expect(points(placed, 'workshop', MAC_WEEK)).toEqual([0, 104]);
      expect(points(placed, 'a', MAC_WEEK)).toEqual([104, 12]);
      expect(points(placed, 'c', MAC_WEEK)).toEqual([128, 12]);
      // Two of the three have ended: the fourth takes the room of both.
      expect(byId(placed).d).toMatchObject({ kind: 'sliver' });
      expect(points(placed, 'd', MAC_WEEK)).toEqual([116, 24]);
    });

    it('keeps two declined events that run together slivers, though one starts first', () => {
      const placed = byId(
        layoutDayColumn(
          [
            declined('demo', '13:00', '15:00'),
            declined('review', '14:00', '15:00'),
            at('workshop', '14:00', '15:00'),
          ],
          PHONE_WEEK,
        ),
      );
      expect(placed.demo).toMatchObject({ kind: 'sliver' });
      expect(placed.review).toMatchObject({ kind: 'sliver' });
    });

    it('moves the events beside it over, three abreast while each keeps a title', () => {
      const day = [
        declined('fair', '09:00', '12:00'),
        at('a', '09:00', '10:00'),
        at('b', '09:00', '10:00'),
        at('c', '09:00', '10:00'),
        at('later', '13:00', '14:00'),
      ];
      const placed = layoutDayColumn(day, PHONE_DAY);
      expect(byId(placed).fair).toMatchObject({ kind: 'block', slim: true });
      expect(points(placed, 'a', PHONE_DAY)).toEqual([0, 79]);
      expect(points(placed, 'c', PHONE_DAY)).toEqual([159, 79]);
      // Nothing declined runs beside it.
      expect(byId(placed).later).toMatchObject({ left: 0, width: 1 });
    });

    it('is a sliver where the slim column would leave the events beside it no title', () => {
      // Four abreast have 85 points each on an iPhone's day; less three tenths, under 68.
      const four = layoutDayColumn(
        [
          declined('fair', '09:00', '12:00'),
          at('a', '09:00', '10:00'),
          at('b', '09:00', '10:00'),
          at('c', '09:00', '10:00'),
          at('d', '09:30', '10:30'),
        ],
        PHONE_DAY,
      );
      expect(byId(four).fair).toMatchObject({ kind: 'sliver' });
      expect(points(four, 'fair', PHONE_DAY)).toEqual([328, 12]);
      for (const id of ['a', 'b', 'c', 'd']) {
        expect(byId(four)[id]).toMatchObject({ kind: 'block', layer: 0 });
        expect(byId(four)[id]!.width * PHONE_DAY).toBeCloseTo(82);
      }
      // Two abreast in the Mac's week: 70 points each, and 49 beside a slim column.
      const two = layoutDayColumn(
        [
          declined('demo', '14:00', '15:00'),
          at('workshop', '14:00', '15:00'),
          at('review', '14:00', '15:00'),
        ],
        MAC_WEEK,
      );
      expect(byId(two).demo).toMatchObject({ kind: 'sliver' });
      expect(points(two, 'workshop', MAC_WEEK)).toEqual([0, 64]);
      expect(points(two, 'review', MAC_WEEK)).toEqual([64, 64]);
    });

    it('leaves an event alone that already ends short of the slim column', () => {
      // The standup halves the conference; the declined hour finds room beside it.
      const day = [
        at('conference', '09:00', '17:00'),
        at('standup', '10:00', '11:00'),
        declined('sync', '14:00', '15:00'),
      ];
      const phone = layoutDayColumn(day, PHONE_DAY);
      expect(points(phone, 'conference', PHONE_DAY)).toEqual([0, 170]);
      expect(points(phone, 'standup', PHONE_DAY)).toEqual([170, 170]);
      expect(points(phone, 'sync', PHONE_DAY)).toEqual([238, 102]);
      expect(byId(phone).sync).toMatchObject({ kind: 'block', slim: true });
      // And no narrower column makes the conference a rail for it.
      const mac = layoutDayColumn(day, MAC_WEEK, 45);
      expect(byId(mac).conference).toMatchObject({ kind: 'block' });
      expect(points(mac, 'conference', MAC_WEEK)).toEqual([0, 70]);
    });

    it('moves only the events beside it and those to their left, not the rest of their cluster', () => {
      const placed = layoutDayColumn(
        [
          at('early', '09:00', '12:00'),
          at('other', '09:00', '10:00'),
          at('late', '11:00', '13:00'),
          declined('sync', '12:30', '13:00'),
        ],
        PHONE_DAY,
      );
      // `late` stands in the slim column's way, and `early` to its left.
      expect(points(placed, 'early', PHONE_DAY)).toEqual([0, 119]);
      expect(points(placed, 'late', PHONE_DAY)).toEqual([119, 119]);
      // `other` is to the right of `early` and over before the declined event starts.
      expect(points(placed, 'other', PHONE_DAY)).toEqual([170, 170]);
      expect(points(placed, 'sync', PHONE_DAY)).toEqual([238, 102]);
    });

    it('takes a declined event without a length as beside the event that starts with it', () => {
      const placed = layoutDayColumn(
        [declined('ping', '09:00', '09:00'), at('standup', '09:00', '10:00')],
        PHONE_DAY,
      );
      expect(byId(placed).ping).toMatchObject({ kind: 'block', slim: true });
      expect(points(placed, 'ping', PHONE_DAY)).toEqual([238, 102]);
      expect(points(placed, 'standup', PHONE_DAY)).toEqual([0, 238]);
      // Without room for a slim column the standup would cover its title: a sliver.
      for (const columnWidth of [MAC_WEEK_NARROW, PHONE_WEEK]) {
        const narrow = layoutDayColumn(
          [declined('ping', '09:00', '09:00'), at('standup', '09:00', '10:00')],
          columnWidth,
        );
        expect(byId(narrow).ping).toMatchObject({ kind: 'sliver' });
        expect(byId(narrow).standup).toMatchObject({ kind: 'block', layer: 0 });
      }
    });

    it('keeps a declined event out of the rails, and every block clear of it', () => {
      const placed = layoutDayColumn(
        [...CROWDED, declined('fair', '09:00', '18:00')],
        PHONE_DAY,
        45,
      );
      // The day is too crowded for a slim column, and starts with it: a sliver at the right edge.
      expect(byId(placed).fair).toMatchObject({ kind: 'sliver' });
      expect(byId(placed).fair?.head).toBeUndefined();
      expect(points(placed, 'fair', PHONE_DAY)).toEqual([328, 12]);
      const edge = 328 / PHONE_DAY + 1e-9;
      for (const entry of placed.filter((other) => other.id !== 'fair')) {
        expect(entry.left + entry.width).toBeLessThanOrEqual(edge);
        if (entry.head) {
          expect(entry.head.left + entry.head.width).toBeLessThanOrEqual(edge);
        }
      }
      // The long events are rails as without it.
      expect(byId(placed).workshops).toMatchObject({ kind: 'rail' });
    });

    it('lays a column not measured yet out with the slim column at three tenths', () => {
      const placed = byId(
        layoutDayColumn([declined('budget', '12:00', '13:00'), at('lunch', '12:30', '13:30')], 0),
      );
      expect(placed.lunch).toMatchObject({ left: 0, width: 0.7 });
      expect(placed.budget).toMatchObject({ kind: 'block', slim: true, width: 0.3 });
      expect(placed.budget?.left).toBeCloseTo(0.7);
    });

    it('gives a draft and a timed task the width too', () => {
      const placed = layoutDayColumn(
        [declined('budget', '12:00', '13:00'), at('draft', '12:00', '13:00', true)],
        PHONE_DAY,
      );
      expect(points(placed, 'draft', PHONE_DAY)).toEqual([0, 238]);
      expect(byId(placed).budget).toMatchObject({ slim: true });
    });
  });
});

describe('timedEventBox', () => {
  const timeZone = 'Europe/Vienna';
  const range = (date: string) => dayRange(Temporal.PlainDate.from(date), timeZone);
  const day = range('2026-03-28');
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
    const springDay = range('2026-03-29');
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
    const fallDay = range('2026-10-25');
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

  // The clocks change at 2 and 3 in Vienna, at midnight in Cairo (a day that
  // starts at 01:00, and one with 23:00 twice), by half an hour on Lord Howe.
  it.each([
    ['Europe/Vienna', '2026-03-29', 23],
    ['Europe/Vienna', '2026-10-25', 25],
    ['Africa/Cairo', '2026-04-24', 23],
    ['Africa/Cairo', '2026-10-29', 25],
    ['Australia/Lord_Howe', '2026-04-05', 24.5],
    ['Australia/Lord_Howe', '2026-10-04', 23.5],
    ['Asia/Kolkata', '2026-10-25', 24],
  ])('reads the clock in %s from the day before to the day after %s', (zone, date, hours) => {
    const changeDay = Temporal.PlainDate.from(date);
    const changeRange = dayRange(changeDay, zone);
    expect(changeRange.endUtc - changeRange.startUtc).toBe(hours * 3_600_000);

    for (const days of [-1, 0, 1]) {
      const { endUtc, startUtc } = dayRange(changeDay.add({ days }), zone);
      for (let at = startUtc; at < endUtc; at += 5 * 60_000) {
        const clock = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone);
        expect(
          timedEventBox({ endUtc: at, startUtc: at }, 'a', { endUtc, startUtc }, zone).startMinute,
        ).toBe(clock.hour * 60 + clock.minute);
      }
    }
  });
});

describe('wallClockMinutes', () => {
  it('reads the local minute on a 23-hour day', () => {
    const nine = Temporal.ZonedDateTime.from('2026-03-29T09:15:00+02:00[Europe/Vienna]');
    expect(wallClockMinutes(nine.epochMilliseconds, 'Europe/Vienna')).toBe(9 * 60 + 15);
  });
});

describe('heldHeadPin', () => {
  // A grid of 56 points an hour, heads of 42.
  const hour = 56;
  const head = 42;

  it('holds the first head at the top of the view', () => {
    expect(heldHeadPin(500, head, [])).toBe(0);
  });

  it('holds a head under those of the rails that still run', () => {
    expect(heldHeadPin(12 * hour, head, [17 * hour])).toBe(head);
    expect(heldHeadPin(12 * hour, head, [17 * hour, 18 * hour])).toBe(2 * head);
  });

  it('moves a head up with the one above it as that one leaves with its rail, then holds it at the top', () => {
    const ends = [11 * hour];
    // The earlier rail's last 28 points are in view: its head shows that much.
    expect(heldHeadPin(11 * hour - head, head, ends)).toBe(head);
    expect(heldHeadPin(11 * hour - 28, head, ends)).toBe(28);
    expect(heldHeadPin(11 * hour, head, ends)).toBe(0);
    expect(heldHeadPin(14 * hour, head, ends)).toBe(0);
  });

  it('closes the row of a rail that ended, whatever rows are held above it', () => {
    // The second rail ends at 11:00, the first runs on: the third head
    // moves from the third row into the second and stays under the first.
    const ends = [17 * hour, 11 * hour];
    expect(heldHeadPin(9 * hour, head, ends)).toBe(2 * head);
    expect(heldHeadPin(11 * hour - head - 10, head, ends)).toBe(head + 10);
    expect(heldHeadPin(11 * hour, head, ends)).toBe(head);
  });

  it('follows two heads that leave together up through both rows', () => {
    const ends = [11 * hour, 11 * hour];
    expect(heldHeadPin(11 * hour - 2 * head, head, ends)).toBe(2 * head);
    expect(heldHeadPin(11 * hour - 50, head, ends)).toBe(50);
    expect(heldHeadPin(11 * hour - 10, head, ends)).toBe(10);
  });

  it('never holds a head down for a rail that ended before its own started', () => {
    // Scrolled to 8:00, a rail that ends at 9:00 has its head held; one
    // that starts at 10:00 is further down than any pin it could ask for.
    const start = 10 * hour;
    const scroll = 8 * hour;
    expect(heldHeadPin(scroll, head, [9 * hour])).toBeLessThanOrEqual(start - scroll);
  });
});
