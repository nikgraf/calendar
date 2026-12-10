// Checks that narrow a value by looking at it, for code that would otherwise
// cast (`as`) or assert (`!`): both lint as errors in source
// (`no-unsafe-type-assertion`, `no-non-null-assertion` in vite.config.ts).
// A value from outside a schema covers (JSON, a bridge's reply) is decoded
// with Schema instead; these are for the small checks in plain code.

/** An object a field can be read from by name: not null, not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `value` is one of `values`: a string read from outside, checked against a closed set. */
export const isOneOf = <const T extends string | number>(
  values: ReadonlyArray<T>,
  value: unknown,
): value is T => values.some((candidate) => candidate === value);

/** A list that holds at least one item: its first is there to read. */
export type NonEmpty<T> = readonly [T, ...Array<T>];

export const isNonEmpty = <T>(list: ReadonlyArray<T>): list is NonEmpty<T> => list.length > 0;

/** The last item of a list that holds at least one. */
export const lastOf = <T>(list: NonEmpty<T>): T => list.at(-1) ?? list[0];
