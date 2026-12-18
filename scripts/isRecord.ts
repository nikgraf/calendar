// Core's `isRecord` (packages/core/src/guards.ts), for the scripts a CI job
// runs from a checkout of `scripts/` alone, where nothing outside it exists
// (sparseCheckout.test.ts).

/** An object a field can be read from by name: not null, not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
