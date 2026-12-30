import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';
import { layoutDayColumn } from './dayGrid.ts';

const Start = Schema.Int.check(Schema.isBetween({ maximum: 1380, minimum: 0 }));
const Duration = Schema.Int.check(Schema.isBetween({ maximum: 600, minimum: 5 }));
const Boxes = Schema.Array(
  Schema.Struct({
    duration: Duration,
    keepsColumn: Schema.Boolean,
    start: Start,
    yields: Schema.Boolean,
  }),
).check(Schema.isMaxLength(24));
// From an iPhone week's column to a wide day.
const ColumnWidth = Schema.Int.check(Schema.isBetween({ maximum: 900, minimum: 40 }));

// None, or as long as the apps ask for and beyond.
const HeadMinutes = Schema.Int.check(Schema.isBetween({ maximum: 90, minimum: 0 }));

const EPSILON = 1e-9;

it.prop(
  'every box is drawn once, inside the column, and only a later layer covers another below its clear head',
  { boxes: Boxes, columnWidth: ColumnWidth, headMinutes: HeadMinutes },
  ({ boxes, columnWidth, headMinutes }) => {
    const input = boxes.map((box, index) => ({
      endMinute: box.start + box.duration,
      id: String(index),
      keepsColumn: box.keepsColumn,
      startMinute: box.start,
      yields: box.yields,
    }));
    const meets = (a: (typeof input)[number], b: (typeof input)[number]) =>
      a.startMinute < b.endMinute && b.startMinute < a.endMinute;
    const placed = layoutDayColumn(input, columnWidth, headMinutes);

    expect(placed.map((entry) => entry.id).toSorted()).toEqual(
      input.map((entry) => entry.id).toSorted(),
    );
    // Paint order: rails first, then each layer over the last.
    const order = placed.map((entry) => (entry.kind === 'block' ? entry.layer : -1));
    expect(order).toEqual(order.toSorted((a, b) => a - b));

    // A rail's head is a block among the blocks: where its rail starts, no
    // longer than asked, and from its lane on when it is joined.
    const heads = placed.flatMap((entry) => (entry.head ? [{ ...entry, ...entry.head }] : []));
    for (const rail of placed) {
      expect(rail.head === undefined).toBe(rail.kind !== 'rail' || headMinutes === 0);
      if (rail.head) {
        expect(rail.head.height).toBeLessThanOrEqual(headMinutes / 1440 + EPSILON);
        expect(rail.head.height).toBeLessThanOrEqual(rail.height + EPSILON);
        expect(rail.head.clearHeight).toBeGreaterThan(0);
        expect(rail.head.clearHeight).toBeLessThanOrEqual(rail.head.height + EPSILON);
        expect(rail.head.left + rail.head.width).toBeLessThanOrEqual(1 + EPSILON);
        if (rail.head.joined) {
          expect(rail.head.left).toBeCloseTo(rail.left);
        } else {
          expect(rail.head.left).toBeGreaterThan(rail.left);
        }
      }
    }
    const drawn = [...placed.filter((entry) => entry.kind === 'block'), ...heads];
    for (const [index, entry] of drawn.entries()) {
      for (const other of drawn.slice(index + 1)) {
        const sameTime =
          entry.top < other.top + other.height - EPSILON &&
          other.top < entry.top + entry.height - EPSILON;
        const apart =
          entry.left + entry.width <= other.left + EPSILON ||
          other.left + other.width <= entry.left + EPSILON;
        if (sameTime && !apart) {
          const [lower, upper] = entry.layer < other.layer ? [entry, other] : [other, entry];
          expect(upper.layer).toBeGreaterThan(lower.layer);
          expect(upper.top).toBeGreaterThanOrEqual(lower.top + lower.clearHeight - EPSILON);
        }
      }
    }

    for (const [index, entry] of placed.entries()) {
      const source = input[Number(entry.id)]!;
      expect(entry.top).toBeCloseTo(source.startMinute / 1440);
      expect(entry.left).toBeGreaterThanOrEqual(0);
      expect(entry.width).toBeGreaterThan(0);
      expect(entry.left + entry.width).toBeLessThanOrEqual(1 + EPSILON);
      expect(entry.clearHeight).toBeGreaterThan(0);
      expect(entry.clearHeight).toBeLessThanOrEqual(entry.height + EPSILON);
      // An event that yields leaves the columns exactly while one that does
      // not runs beside it: for a slim column with room for a word, for a
      // sliver at the right edge, or to lie under the others at full width.
      const aside = source.yields && input.some((other) => !other.yields && meets(other, source));
      if (!aside) {
        expect(entry.slim).toBeUndefined();
        expect(entry.kind).not.toBe('sliver');
      } else if (entry.slim) {
        expect(entry.kind).toBe('block');
        expect(entry.layer).toBe(0);
        expect(entry.width * columnWidth).toBeGreaterThanOrEqual(48 - 1e-6);
        expect(entry.left * columnWidth).toBeGreaterThanOrEqual(68 - 1e-6);
      } else if (entry.kind === 'sliver') {
        // 12 points each, more where it spans the room of one that has ended.
        expect(entry.left).toBeGreaterThanOrEqual(0.6 - EPSILON);
      } else {
        // Under the others: to the right edge, with the time for a title
        // before the first of them. The pairs above hold them over it.
        expect(entry.kind).toBe('block');
        expect(entry.layer).toBe(0);
        expect(entry.left + entry.width).toBeCloseTo(1);
        expect(entry.clearHeight).toBeGreaterThanOrEqual(
          Math.min(30, source.endMinute - source.startMinute) / 1440 - EPSILON,
        );
      }
      if (entry.kind !== 'block' && !aside) {
        // A rail is a long event that was never asked to keep its column.
        expect(source.keepsColumn).toBe(false);
        expect(source.endMinute - source.startMinute).toBeGreaterThanOrEqual(120);
        expect(entry.left + entry.width).toBeLessThanOrEqual(0.4 + EPSILON);
      }
      for (const other of placed.slice(index + 1)) {
        const sameTime =
          entry.top < other.top + other.height - EPSILON &&
          other.top < entry.top + entry.height - EPSILON;
        const apart =
          entry.left + entry.width <= other.left + EPSILON ||
          other.left + other.width <= entry.left + EPSILON;
        if (sameTime && !apart) {
          expect(entry.kind).toBe('block');
          expect(other.layer).toBeGreaterThan(entry.layer);
          expect(other.top).toBeGreaterThanOrEqual(entry.top + entry.clearHeight - EPSILON);
        }
      }
    }
  },
);
