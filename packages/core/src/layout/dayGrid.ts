import type { UtcRange } from '../time/ranges.ts';
import { Temporal } from '../time/temporal.ts';
import { MINUTE_MS, DAY_MINUTES } from '../time/units.ts';

/**
 * Day-column layout. Overlapping events form clusters; within a cluster
 * each event takes the leftmost free column and grows into the free
 * columns to its right. Columns alone turn a crowded day into slivers, so
 * two rules follow the column's width in points:
 *
 * - Rails. While a cluster's columns would be narrower than `MIN_COLUMN`,
 *   its longest event that others start inside leaves the columns for a
 *   narrow lane at the column's left edge, and the rest share what is
 *   left. Rails take at most `RAIL_SHARE` of the column; a day with more
 *   long events than fit draws all its lanes thinner.
 * - Heads. A rail is a line without words, so its event starts as a block
 *   among the others, `headMinutes` long, that holds the title: the head.
 *   It takes the leftmost place in its row and reaches back to its lane,
 *   so head and line are one shape; of two heads in one row only the
 *   first to start does.
 * - Overlap. A cluster still too narrow is not split further. Events that
 *   start within `NEAR_MINUTES` of each other share the width; one that
 *   starts later lies over the earlier ones, indented a step, so each
 *   keeps a head as wide as the column allows.
 * - The slim column. An event that `yields` (a declined one) keeps its
 *   place only while it has the time to itself. While an event that does
 *   not yield runs beside it, it leaves the columns for a slim one at the
 *   right edge, `SLIM_SHARE` of the width. The others are laid out as if
 *   it were not there, and only those in its way move over. A slim column
 *   writes a title alone. Where it would hold none, or leave a block that
 *   moves over for it none, the event lies under the others instead, as in
 *   the overlap: it keeps the width and its title, and a block that starts
 *   `NEAR_MINUTES` or more after it lies over it, short of `SLIM_THIN` at
 *   the right edge. One whose title a block would cover from the start is
 *   a sliver there, `SLIM_THIN` wide and without words.
 *
 * `top` and `height` are fractions (0..1) of the day, `left` and `width`
 * of the column's width.
 *
 * The column is a fixed 24-hour wall clock — the hour lines, slot clicks and
 * drags all assume it — so boxes are placed by wall-clock minute, never by
 * elapsed time. On a 23- or 25-hour DST day an event still sits beside its
 * hour label.
 */

/** A side-by-side column narrower than this, in points, no longer shows a title. */
const MIN_COLUMN = 68;
/** Only an event at least this long steps aside into a rail. */
const RAIL_MIN_MINUTES = 120;
/** The most of a column's width its rails may take. */
const RAIL_SHARE = 0.4;
/**
 * Starts closer than this share the width; a later one lies over. Half an
 * hour is the shortest head that still holds a line of title at both apps'
 * hour heights.
 */
const NEAR_MINUTES = 30;
/** How much of the column's width the slim column takes. */
const SLIM_SHARE = 0.3;
/** A slim column narrower than this, in points, holds no word of a title. */
const SLIM_MIN = 48;
/** How much, in points, shows at the right edge of an event whose slim column has no room. */
const SLIM_THIN = 12;

export interface TimedBox {
  /** Wall-clock minutes from the column's midnight; clipped to 0..1440. */
  readonly endMinute: number;
  readonly id: string;
  /** Never a rail: a draft, whose block says what it is. */
  readonly keepsColumn?: boolean;
  readonly startMinute: number;
  /**
   * A declined event: beside one that does not yield it takes the slim
   * column at the right edge, and gives the others the rest.
   */
  readonly yields?: boolean;
}

/** A rail's title block: where its event starts, among the blocks. */
export interface RailHead {
  /** How much of the head, from its top, no later box lies over. */
  readonly clearHeight: number;
  /**
   * Where the day's rails that start before this one end, in the order
   * they start: held in view, the head sits under theirs (`heldHeadPin`).
   */
  readonly earlierEnds: ReadonlyArray<number>;
  readonly height: number;
  /** It starts at its rail's left edge: head and line draw as one shape. */
  readonly joined: boolean;
  readonly layer: number;
  readonly left: number;
  /**
   * Its place among the held heads it can meet, the lowest on top. A head
   * leaving with its rail slides up into the rows above it, so it ranks
   * one under the deepest earlier rail that runs where its own starts and
   * whose head is still there when this one leaves; 0 without one.
   */
  readonly rank: number;
  readonly width: number;
}

/**
 * How far below the top of the view a rail's head is held once the grid
 * has scrolled past the rail's start: under the heads of the rails that
 * started before it, each `headHeight` tall, and up into their place as
 * each one's end scrolls by. So a head stays at the top of the view until
 * its own rail ends, and never waits under a row whose event is over.
 * `earlierEnds` and `scroll` are in the caller's units from the grid's
 * top; a rail that ended before this one starts never holds it down.
 */
export const heldHeadPin = (
  scroll: number,
  headHeight: number,
  earlierEnds: ReadonlyArray<number>,
): number => {
  'worklet';
  // The lowest bottom edge of the heads so far, from the view's top: the
  // next head's pin. A head leaves with its rail's end, so its edge is
  // never below that.
  let edge = 0;
  for (const end of earlierEnds) {
    edge = Math.max(edge, Math.min(edge + headHeight, end - scroll));
  }
  return edge;
};

export interface PositionedBox {
  /**
   * How much of the box, from its top, no later box lies over; `height`
   * when nothing does. What a block writes has to fit in here.
   */
  readonly clearHeight: number;
  /** A rail's title block, at the rail's `top`. A stripe has none. */
  readonly head?: RailHead;
  readonly height: number;
  readonly id: string;
  /**
   * A `rail` is a lane at the column's left edge, a line whose `head`
   * holds the title. A `stripe` is a line without words: a rail in a
   * column too narrow for them. A `sliver` is a block too thin for words,
   * at the right edge: an event that yields, has no room for its slim
   * column, and has no time to itself for a title before the others start.
   */
  readonly kind: 'block' | 'rail' | 'sliver' | 'stripe';
  /** How many boxes deep it lies over earlier ones; 0 sits on the column. */
  readonly layer: number;
  readonly left: number;
  /** A block in the slim column at the right edge: it writes its title alone. */
  readonly slim?: true;
  readonly top: number;
  readonly width: number;
}

/** Minutes since local midnight at `epochMs` — where the "now" line sits. */
export const wallClockMinutes = (epochMs: number, timeZone: string): number => {
  const zoned = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(timeZone);
  return zoned.hour * 60 + zoned.minute + zoned.second / 60;
};

/**
 * Wall-clock minutes of `epochMs` in the column of the day that `range`
 * spans, clamped to it. A grid asks this for every event on every render,
 * and a zone conversion is the costly step. A day of 24 hours keeps one
 * offset, so the wall clock there is the time since midnight; only a day
 * the clocks change asks the zone.
 */
const minuteOnDay = (epochMs: number, range: UtcRange, timeZone: string): number => {
  if (epochMs < range.startUtc) {
    return 0;
  }
  if (epochMs >= range.endUtc) {
    return DAY_MINUTES;
  }
  return range.endUtc - range.startUtc === DAY_MINUTES * MINUTE_MS
    ? (epochMs - range.startUtc) / MINUTE_MS
    : wallClockMinutes(epochMs, timeZone);
};

/** A timed event's box in the column of the day `range` spans (its `dayRange`), clipped to it. */
export const timedEventBox = (
  event: { readonly endUtc: number; readonly startUtc: number },
  id: string,
  range: UtcRange,
  timeZone: string,
): TimedBox => {
  const startMinute = minuteOnDay(event.startUtc, range, timeZone);
  // Inside a fall-back's repeated hour a short event can end at an earlier
  // wall-clock minute than it starts; draw it at its start, minimum height.
  const endMinute = Math.max(minuteOnDay(event.endUtc, range, timeZone), startMinute);
  return { endMinute, id, startMinute };
};

interface Entry {
  readonly end: number;
  /** The lane of the rail this is the head of. */
  readonly headLane?: number;
  readonly id: string;
  readonly keepsColumn: boolean;
  readonly start: number;
  readonly yields: boolean;
}

interface Packed {
  readonly column: number;
  readonly entry: Entry;
  /** How many columns wide it may draw: its own and the free ones to its right. */
  readonly span: number;
}

interface Cluster {
  readonly columns: number;
  readonly end: number;
  readonly items: ReadonlyArray<Packed>;
  readonly start: number;
}

/** What follows the column's width: how wide a rail is, and how far a layer is indented. */
interface Tier {
  readonly labelled: boolean;
  readonly rail: number;
  readonly step: number;
}

/** A rail's width where its lanes, at their usual width, cannot hold the day's long events. */
const THIN_RAIL = 8;

const tierOf = (columnWidth: number): Tier => {
  if (columnWidth >= 200) {
    return { labelled: true, rail: 15, step: 12 };
  }
  // The Mac's week in its default window, the side panel open, is 89 points a day.
  if (columnWidth >= 80) {
    return { labelled: true, rail: 15, step: 8 };
  }
  return { labelled: false, rail: 6, step: 4 };
};

const overlaps = (a: Entry, b: Entry): boolean => a.start < b.end && b.start < a.end;

/** A stretch of the day, in minutes. */
type Span = Pick<Entry, 'end' | 'start'>;

/** Two entries that cannot share a column: the one that starts first ends after the other starts. */
const collide = (a: Span, b: Span): boolean => {
  const aFirst = a.start < b.start || (a.start === b.start && a.end >= b.end);
  return aFirst ? a.end > b.start : b.end > a.start;
};

/**
 * Each entry in the leftmost column free for it. Heads choose first, in
 * the order their rails start, so the first to start stands at its lane;
 * of two that start together the innermost lane's does, which is the one
 * next to the blocks. The rest follow in their order.
 */
const columnsOf = (members: ReadonlyArray<Entry>): Map<Entry, number> => {
  const heads = members
    .filter((entry) => entry.headLane !== undefined)
    .sort((a, b) => a.start - b.start || (b.headLane ?? 0) - (a.headLane ?? 0));
  const columns = new Map<Entry, number>();
  for (const entry of [...heads, ...members.filter((member) => member.headLane === undefined)]) {
    const taken = new Set(
      [...columns].filter(([other]) => collide(other, entry)).map(([, column]) => column),
    );
    let column = 0;
    while (taken.has(column)) {
      column += 1;
    }
    columns.set(entry, column);
  }
  return columns;
};

const spanOf = (
  item: Omit<Packed, 'span'>,
  items: ReadonlyArray<Omit<Packed, 'span'>>,
  columns: number,
): number => {
  let span = 1;
  while (
    item.column + span < columns &&
    !items.some((other) => other.column === item.column + span && overlaps(other.entry, item.entry))
  ) {
    span += 1;
  }
  return span;
};

/** Clusters of overlapping entries, each entry in the leftmost column free for it. */
const pack = (entries: ReadonlyArray<Entry>): Array<Cluster> => {
  const clusters: Array<Cluster> = [];
  let members: Array<Entry> = [];
  let end = Number.NEGATIVE_INFINITY;

  const flush = () => {
    const [first] = members;
    if (!first) {
      return;
    }
    const columnOf = columnsOf(members);
    const open = members.map((entry) => ({ column: columnOf.get(entry) ?? 0, entry }));
    const columns = Math.max(...open.map((item) => item.column)) + 1;
    clusters.push({
      columns,
      end,
      items: open.map((item) => ({ ...item, span: spanOf(item, open, columns) })),
      start: first.start,
    });
    members = [];
    end = Number.NEGATIVE_INFINITY;
  };

  // Hermes has no toSorted: sort a copy.
  for (const entry of [...entries].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (entry.start >= end) {
      flush();
    }
    members.push(entry);
    end = Math.max(end, entry.end);
  }
  flush();

  return clusters;
};

const lanesOf = (rails: ReadonlyArray<Entry>): Map<Entry, number> =>
  new Map(
    pack(rails).flatMap((cluster) =>
      cluster.items.map((item): [Entry, number] => [item.entry, item.column]),
    ),
  );

/** The width, in points, the rails beside `span` take from the column. */
const railInset = (
  lanes: ReadonlyMap<Entry, number>,
  span: { readonly end: number; readonly start: number },
  rail: number,
): number => {
  let lane = -1;
  for (const [entry, column] of lanes) {
    if (entry.start < span.end && entry.end > span.start) {
      lane = Math.max(lane, column);
    }
  }
  return (lane + 1) * rail;
};

/** The cluster's longest event that may step aside: long, and with another starting inside it. */
const railCandidate = (cluster: Cluster, passed: ReadonlySet<Entry>): Entry | undefined =>
  cluster.items
    .map((item) => item.entry)
    .filter(
      (entry) =>
        !entry.keepsColumn &&
        !passed.has(entry) &&
        entry.end - entry.start >= RAIL_MIN_MINUTES &&
        cluster.items.some(
          (other) => other.entry.start > entry.start && other.entry.start < entry.end,
        ),
    )
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)[0];

const placed = (
  entry: Entry,
  shape: Pick<PositionedBox, 'kind' | 'layer' | 'left' | 'width'>,
  clearMinutes: number,
): PositionedBox => ({
  clearHeight: clearMinutes / DAY_MINUTES,
  height: (entry.end - entry.start) / DAY_MINUTES,
  id: entry.id,
  kind: shape.kind,
  layer: shape.layer,
  left: shape.left,
  top: entry.start / DAY_MINUTES,
  width: shape.width,
});

/**
 * Moves events to the rails, longest first, until every cluster's columns
 * are wide enough, nothing is left that may move, or the rails are full.
 */
const planRails = (
  entries: ReadonlyArray<Entry>,
  columnWidth: number,
  rail: number,
): {
  /** An event that would have moved found the rails full. */
  readonly full: boolean;
  readonly lanes: ReadonlyMap<Entry, number>;
  readonly rest: ReadonlyArray<Entry>;
} => {
  let rails: Array<Entry> = [];
  let rest = [...entries];
  let lanes = new Map<Entry, number>();
  const passed = new Set<Entry>();
  let full = false;
  // Each turn moves one event to the rails or passes it over for good.
  for (let turn = 0; turn < entries.length; turn += 1) {
    let pick: Entry | undefined;
    for (const cluster of pack(rest)) {
      const room = columnWidth - railInset(lanes, cluster, rail);
      if (cluster.columns > 1 && room / cluster.columns < MIN_COLUMN) {
        pick = railCandidate(cluster, passed);
        if (pick) {
          break;
        }
      }
    }
    if (!pick) {
      break;
    }
    const moved = pick;
    const next = [...rails, moved];
    const nextLanes = lanesOf(next);
    if ((Math.max(...nextLanes.values()) + 1) * rail > columnWidth * RAIL_SHARE) {
      passed.add(moved);
      full = true;
    } else {
      rails = next;
      lanes = nextLanes;
      rest = rest.filter((entry) => entry !== moved);
    }
  }
  return { full, lanes, rest };
};

/** A box where the layout put it, with the entry it stands for and its column in its row. */
interface Laid {
  readonly box: PositionedBox;
  readonly column: number;
  readonly entry: Entry;
}

/** A cluster's items in their columns, inside the `room` that starts at `left`. */
const inColumns = (
  cluster: Cluster,
  left: number,
  room: number,
  layer: number,
  clearMinutes: (entry: Entry) => number,
): Array<Laid> =>
  cluster.items.map((item) => ({
    box: placed(
      item.entry,
      {
        kind: 'block',
        layer,
        left: left + (item.column * room) / cluster.columns,
        width: (room / cluster.columns) * item.span,
      },
      clearMinutes(item.entry),
    ),
    column: item.column,
    entry: item.entry,
  }));

/**
 * Entries that share the width: connected through pairs that overlap and
 * start within `NEAR_MINUTES` of each other. Ordered by earliest start.
 */
const nearGroups = (members: ReadonlyArray<Entry>): Array<Array<Entry>> => {
  const sorted = [...members].sort((a, b) => a.start - b.start || b.end - a.end);
  const parent = sorted.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    let next = parent[root];
    while (next !== undefined && next !== root) {
      root = next;
      next = parent[root];
    }
    return root;
  };
  sorted.forEach((entry, index) => {
    for (const [offset, later] of sorted.slice(index + 1).entries()) {
      const other = index + 1 + offset;
      if (overlaps(entry, later) && later.start - entry.start < NEAR_MINUTES) {
        parent[find(other)] = find(index);
      }
    }
  });
  const groups = new Map<number, Array<Entry>>();
  sorted.forEach((entry, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), entry]);
  });
  return [...groups.values()];
};

/**
 * A cluster too narrow for columns. Each group of near starts shares the
 * width; a group lies one layer over every earlier group it starts
 * inside, indented a step per layer (never past half the room).
 */
const cascade = (
  members: ReadonlyArray<Entry>,
  left: number,
  room: number,
  step: number,
): Array<Laid> => {
  const groups = nearGroups(members);
  const groupOf = new Map<Entry, number>();
  groups.forEach((group, index) => {
    for (const entry of group) {
      groupOf.set(entry, index);
    }
  });
  const liesOver = (upper: Entry, lower: Entry): boolean =>
    groupOf.get(upper) !== groupOf.get(lower) &&
    overlaps(upper, lower) &&
    upper.start - lower.start >= NEAR_MINUTES;
  const layerOf = new Map<Entry, number>();
  const layered = groups.map((group) => {
    let layer = 0;
    for (const entry of group) {
      for (const lower of members) {
        // Only earlier groups have a layer yet, so the layers can never go in a circle.
        const under = layerOf.get(lower);
        if (under !== undefined && liesOver(entry, lower)) {
          layer = Math.max(layer, under + 1);
        }
      }
    }
    for (const entry of group) {
      layerOf.set(entry, layer);
    }
    return { group, layer };
  });
  const clearMinutes = (entry: Entry): number =>
    Math.min(
      entry.end - entry.start,
      ...members
        .filter((upper) => liesOver(upper, entry))
        .map((upper) => upper.start - entry.start),
    );
  return layered.flatMap(({ group, layer }) => {
    const indent = Math.min(layer * step, room / 2);
    return pack(group).flatMap((cluster) =>
      inColumns(cluster, left + indent, room - indent, layer, clearMinutes),
    );
  });
};

/**
 * The rails with their lanes, at the tier's width, or thinner where that
 * width could not hold every long event of the day.
 */
const railsFor = (
  entries: ReadonlyArray<Entry>,
  width: number,
  tier: Tier,
): {
  readonly lanes: ReadonlyMap<Entry, number>;
  readonly rail: number;
  readonly rest: ReadonlyArray<Entry>;
} => {
  const plan = planRails(entries, width, tier.rail);
  return plan.full && tier.labelled
    ? { ...planRails(entries, width, THIN_RAIL), rail: THIN_RAIL }
    : { ...plan, rail: tier.rail };
};

/** A cluster as it is laid out: its blocks, in the room that starts at `from`. */
interface Row {
  readonly from: number;
  readonly items: ReadonlyArray<Laid>;
}

/** Slack for comparing edges that the arithmetic left a hair apart. */
const HAIR = 1e-9;

const rightOf = (item: Laid): number => item.box.left + item.box.width;

/**
 * The entries that leave the columns for the slim one, grouped by those
 * that run together, and the rest of the day: an entry that yields goes
 * while one that does not runs beside it.
 */
const yielding = (
  entries: ReadonlyArray<Entry>,
): { readonly groups: ReadonlyArray<Cluster>; readonly rest: ReadonlyArray<Entry> } => {
  const moved = new Set(
    entries.filter(
      (entry) => entry.yields && entries.some((other) => !other.yields && collide(other, entry)),
    ),
  );
  return { groups: pack([...moved]), rest: entries.filter((entry) => !moved.has(entry)) };
};

/**
 * Makes way in a row for a slim group that takes `taken` of the width at
 * the right edge. A row whose blocks beside the group end short of that
 * stays as it is. Otherwise those blocks move over, scaled into the room
 * that is left, and with them whatever stands to their left while they
 * run: a block that stayed there would end up under them. What stands to
 * their right keeps its place.
 */
const makeWay = (row: Row, group: Span, taken: number): Row => {
  const limit = 1 - taken;
  const beside = row.items.filter((item) => collide(item.entry, group));
  const reach = Math.max(0, ...beside.map(rightOf));
  if (reach <= limit + HAIR) {
    return row;
  }
  const moving = new Set(beside);
  for (let grown = true; grown;) {
    grown = false;
    for (const item of row.items) {
      const inTheWay =
        !moving.has(item) &&
        [...moving].some(
          (other) => collide(item.entry, other.entry) && rightOf(item) <= other.box.left + HAIR,
        );
      if (inTheWay) {
        moving.add(item);
        grown = true;
      }
    }
  }
  const scale = (limit - row.from) / (reach - row.from);
  return {
    from: row.from,
    items: row.items.map((item) =>
      moving.has(item)
        ? {
            ...item,
            box: {
              ...item.box,
              left: row.from + (item.box.left - row.from) * scale,
              width: item.box.width * scale,
            },
          }
        : item,
    ),
  };
};

/** Whether every block that `after` moved is still wide enough for a title. */
const keepsTitles = (
  after: ReadonlyArray<Row>,
  before: ReadonlyArray<Row>,
  width: number,
): boolean =>
  after.every((row, index) =>
    row.items.every(
      (item, place) =>
        item === before[index]?.items[place] || item.box.width * width >= MIN_COLUMN - 1e-6,
    ),
  );

/** When the first block that runs beside `span` starts; none where only rails do. */
const firstBeside = (rows: ReadonlyArray<Row>, span: Span): number | undefined => {
  const starts = rows.flatMap((row) =>
    row.items.filter((item) => collide(item.entry, span)).map((item) => item.entry.start),
  );
  return starts.length > 0 ? Math.min(...starts) : undefined;
};

/**
 * A group without the room for a slim column. An event alone in its group
 * that has `NEAR_MINUTES` to itself before a block starts beside it, or
 * only rails beside it, lies under those blocks, from the rails on
 * (`insetOf`), and writes its title in that time. Any other is a sliver in
 * the room the blocks leave.
 */
const thin = (
  group: Cluster,
  rows: ReadonlyArray<Row>,
  each: number,
  insetOf: (span: Span) => number,
): Array<PositionedBox> =>
  group.items.map((item) => {
    const { entry } = item;
    const length = entry.end - entry.start;
    const first = firstBeside(rows, entry);
    if (group.columns === 1 && (first === undefined || first - entry.start >= NEAR_MINUTES)) {
      const left = insetOf(entry);
      const clear = Math.min(length, (first ?? entry.end) - entry.start);
      return placed(entry, { kind: 'block', layer: 0, left, width: 1 - left }, clear);
    }
    const taken = each * group.columns;
    return placed(
      entry,
      { kind: 'sliver', layer: 0, left: 1 - taken + item.column * each, width: each * item.span },
      length,
    );
  });

/** The rows with every block a layer up in those that have one lying over a box of `under`. */
const liftedOver = (rows: ReadonlyArray<Row>, under: ReadonlyArray<Span>): ReadonlyArray<Row> =>
  rows.map((row) =>
    row.items.some((item) => under.some((span) => collide(item.entry, span)))
      ? {
          from: row.from,
          items: row.items.map((item) => ({
            ...item,
            box: { ...item.box, layer: item.box.layer + 1 },
          })),
        }
      : row,
  );

/**
 * Places the slim groups in the order they start, and makes way for each
 * (`makeWay`). A group is drawn in a slim column where the column has the
 * room beside one title, each of its events gets `SLIM_MIN`, and no block
 * that moves over for it is left without a title. Otherwise the blocks
 * leave it `SLIM_THIN` an event, at most `RAIL_SHARE` of the width, and it
 * is drawn under them or as slivers (`thin`).
 */
const settleSlim = (
  groups: ReadonlyArray<Cluster>,
  rows: ReadonlyArray<Row>,
  width: number,
  insetOf: (span: Span) => number,
): { readonly boxes: Array<PositionedBox>; readonly rows: ReadonlyArray<Row> } => {
  // In points to compare, as a share to place: a column not measured yet is endless.
  const points = Math.max(width * SLIM_SHARE, SLIM_MIN);
  const share = Math.max(SLIM_SHARE, SLIM_MIN / width);
  const fits = points + MIN_COLUMN <= width;
  const boxes: Array<PositionedBox> = [];
  const under: Array<Span> = [];
  let settled = rows;
  for (const group of groups) {
    const tried =
      fits && points / group.columns >= SLIM_MIN
        ? settled.map((row) => makeWay(row, group, share))
        : undefined;
    if (tried !== undefined && keepsTitles(tried, settled, width)) {
      settled = tried;
      const each = share / group.columns;
      boxes.push(
        ...group.items.map((item): PositionedBox => ({
          ...placed(
            item.entry,
            {
              kind: 'block',
              layer: 0,
              left: 1 - share + item.column * each,
              width: each * item.span,
            },
            item.entry.end - item.entry.start,
          ),
          slim: true,
        })),
      );
    } else {
      const each = Math.min(SLIM_THIN / width, RAIL_SHARE / group.columns);
      settled = settled.map((row) => makeWay(row, group, each * group.columns));
      const drawn = thin(group, settled, each, insetOf);
      boxes.push(...drawn);
      under.push(
        ...group.items
          .map((item) => item.entry)
          .filter((entry) => drawn.some((box) => box.id === entry.id && box.kind === 'block')),
      );
    }
  }
  return {
    // Slivers before blocks, as the paint order has them.
    boxes: boxes.sort((a, b) => Number(a.kind === 'block') - Number(b.kind === 'block')),
    rows: liftedOver(settled, under),
  };
};

/**
 * A rail's head, as the blocks' layout placed it. The first in its row
 * reaches back to its lane, over the line of any other rail in between;
 * a second one, whose rail starts while the first's head runs, stays
 * where it stands.
 */
const headOf = (
  laid: Laid,
  railLeft: number,
  held: Pick<RailHead, 'earlierEnds' | 'rank'>,
): RailHead => {
  const joined = laid.column === 0;
  const right = laid.box.left + laid.box.width;
  return {
    clearHeight: laid.box.clearHeight,
    earlierEnds: held.earlierEnds,
    height: laid.box.height,
    joined,
    layer: laid.box.layer,
    left: joined ? railLeft : laid.box.left,
    rank: held.rank,
    width: joined ? right - railLeft : laid.box.width,
  };
};

/**
 * What holding each rail's head in view needs of the rails before it, the
 * rails in the order they start. A head meets an earlier one only on its
 * way out: that one has to run where this rail starts, and to end later
 * than a head's length before this rail does, or its head has left first.
 * Ranking under those alone keeps the ranks low however many rails follow
 * one another through the day; only a chain of rails that each end within
 * a head of the one before takes a rank each.
 */
const heldOrder = (
  rails: ReadonlyArray<Entry>,
  headMinutes: number,
): ReadonlyMap<Entry, Pick<RailHead, 'earlierEnds' | 'rank'>> => {
  const before: Array<{ readonly end: number; readonly rank: number }> = [];
  const held = new Map<Entry, Pick<RailHead, 'earlierEnds' | 'rank'>>();
  for (const rail of rails) {
    const rank = before.reduce(
      (deepest, other) =>
        other.end > rail.start && other.end + headMinutes > rail.end
          ? Math.max(deepest, other.rank + 1)
          : deepest,
      0,
    );
    held.set(rail, { earlierEnds: before.map((other) => other.end / DAY_MINUTES), rank });
    before.push({ end: rail.end, rank });
  }
  return held;
};

/**
 * Lays one day's boxes out in a column `columnWidth` points wide. A column
 * not measured yet (0) lays out as if it had all the room: plain columns.
 * `headMinutes` is how long a rail's head is: as many minutes as the lines
 * it is to hold are tall at the caller's hour height. The boxes come back
 * in paint order: rails by their start, the slim column, then each layer
 * over the last; a rail's head belongs between the blocks, at its own
 * `layer`.
 */
export const layoutDayColumn = (
  boxes: ReadonlyArray<TimedBox>,
  columnWidth: number,
  headMinutes = 0,
): Array<PositionedBox> => {
  const width = columnWidth > 0 ? columnWidth : Number.POSITIVE_INFINITY;
  const entries = boxes
    .map((box): Entry => ({
      end: Math.min(box.endMinute, DAY_MINUTES),
      id: box.id,
      keepsColumn: box.keepsColumn === true,
      start: Math.max(box.startMinute, 0),
      yields: box.yields === true,
    }))
    .filter((entry) => entry.end > 0 && entry.start < DAY_MINUTES);
  const tier = tierOf(width);
  const aside = yielding(entries);
  const { lanes, rail, rest } = railsFor(aside.rest, width, tier);
  // Hermes has no toSorted: sort a copy.
  const railed = [...lanes].sort(([a, laneA], [b, laneB]) => a.start - b.start || laneA - laneB);
  const headed = tier.labelled && headMinutes > 0;
  const heads = new Map<Entry, Entry>(
    railed.map(([entry, lane]): [Entry, Entry] => [
      {
        end: Math.min(entry.start + headMinutes, entry.end),
        headLane: lane,
        id: entry.id,
        keepsColumn: true,
        start: entry.start,
        yields: false,
      },
      entry,
    ]),
  );

  const rows = pack(headed ? [...rest, ...heads.keys()] : rest).map((cluster): Row => {
    const inset = railInset(lanes, cluster, rail);
    const left = inset / width;
    return {
      from: left,
      items:
        cluster.columns < 2 || (width - inset) / cluster.columns >= MIN_COLUMN
          ? inColumns(cluster, left, 1 - left, 0, (entry) => entry.end - entry.start)
          : cascade(
              cluster.items.map((item) => item.entry),
              left,
              1 - left,
              tier.step / width,
            ),
    };
  });
  const slim = settleSlim(
    aside.groups,
    rows,
    width,
    (span) => railInset(lanes, span, rail) / width,
  );
  const laid = slim.rows.flatMap((row) => row.items);
  const held = heldOrder(
    railed.map(([entry]) => entry),
    headMinutes,
  );
  const headByRail = new Map<Entry, RailHead>();
  for (const item of laid) {
    const owner = heads.get(item.entry);
    const order = owner && held.get(owner);
    if (owner && order) {
      headByRail.set(owner, headOf(item, ((lanes.get(owner) ?? 0) * rail) / width, order));
    }
  }
  const rails = railed.map(([entry, lane]): PositionedBox => {
    const head = headByRail.get(entry);
    return {
      ...placed(
        entry,
        {
          kind: tier.labelled ? 'rail' : 'stripe',
          layer: 0,
          left: (lane * rail) / width,
          width: rail / width,
        },
        entry.end - entry.start,
      ),
      ...(head ? { head } : {}),
    };
  });
  const blocks = laid.filter((item) => !heads.has(item.entry)).map((item) => item.box);
  return [...rails, ...slim.boxes, ...blocks.sort((a, b) => a.layer - b.layer)];
};
