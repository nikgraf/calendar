import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';
import { layoutDayColumn } from './dayGrid.ts';

const Start = Schema.Int.check(Schema.isBetween({ maximum: 1380, minimum: 0 }));
const Duration = Schema.Int.check(Schema.isBetween({ maximum: 600, minimum: 5 }));
const Boxes = Schema.Array(
  Schema.Struct({ duration: Duration, keepsColumn: Schema.Boolean, start: Start }),
).check(Schema.isMaxLength(24));
// From an iPhone week's column to a wide day.
const ColumnWidth = Schema.Int.check(Schema.isBetween({ maximum: 900, minimum: 40 }));

const EPSILON = 1e-9;

it.prop(
  'every box is drawn once, inside the column, and only a later layer covers another below its clear head',
  { boxes: Boxes, columnWidth: ColumnWidth },
  ({ boxes, columnWidth }) => {
    const input = boxes.map((box, index) => ({
      endMinute: box.start + box.duration,
      id: String(index),
      keepsColumn: box.keepsColumn,
      startMinute: box.start,
    }));
    const placed = layoutDayColumn(input, columnWidth);

    expect(placed.map((entry) => entry.id).toSorted()).toEqual(
      input.map((entry) => entry.id).toSorted(),
    );
    // Paint order: rails first, then each layer over the last.
    const order = placed.map((entry) => (entry.kind === 'block' ? entry.layer : -1));
    expect(order).toEqual(order.toSorted((a, b) => a - b));

    for (const [index, entry] of placed.entries()) {
      const source = input[Number(entry.id)]!;
      expect(entry.top).toBeCloseTo(source.startMinute / 1440);
      expect(entry.left).toBeGreaterThanOrEqual(0);
      expect(entry.width).toBeGreaterThan(0);
      expect(entry.left + entry.width).toBeLessThanOrEqual(1 + EPSILON);
      expect(entry.clearHeight).toBeGreaterThan(0);
      expect(entry.clearHeight).toBeLessThanOrEqual(entry.height + EPSILON);
      if (entry.kind !== 'block') {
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
