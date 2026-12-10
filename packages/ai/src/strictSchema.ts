import { isRecord } from '@calendar/core';

/**
 * Strict structured outputs (OpenAI's, and a grammar made from a schema
 * for a model served on the device) take a narrower JSON schema than
 * the parsers write: every property required (an optional one becomes
 * nullable), no extra properties anywhere. The answer then carries
 * `null` where the model had nothing to say, which the normalizers read
 * as "omitted" once the nulls are gone. Pure, for the tests.
 */

/** The schema with `null` as one more allowed value. */
const nullable = (schema: Record<string, unknown>): Record<string, unknown> => {
  if (typeof schema['type'] === 'string' && schema['type'] !== 'object') {
    const values: ReadonlyArray<unknown> | undefined = Array.isArray(schema['enum'])
      ? schema['enum']
      : undefined;
    return {
      ...schema,
      ...(values === undefined ? {} : { enum: [...values, null] }),
      type: [schema['type'], 'null'],
    };
  }
  return { anyOf: [schema, { type: 'null' }] };
};

export const strictSchema = (schema: unknown): unknown => {
  if (!isRecord(schema)) {
    return schema;
  }
  if (schema['type'] === 'array' && isRecord(schema['items'])) {
    return { ...schema, items: strictSchema(schema['items']) };
  }
  if (schema['type'] !== 'object' || !isRecord(schema['properties'])) {
    return schema;
  }
  const required = new Set(
    Array.isArray(schema['required'])
      ? schema['required'].filter((key): key is string => typeof key === 'string')
      : [],
  );
  const properties = Object.fromEntries(
    Object.entries(schema['properties']).map(([key, property]) => {
      const strict = strictSchema(property);
      return [key, required.has(key) || !isRecord(strict) ? strict : nullable(strict)];
    }),
  );
  return {
    ...schema,
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  };
};

/** The answer without its nulls: a nullable property the model left null was omitted. */
export const withoutNulls = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== null).map(withoutNulls);
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== null)
        .map(([key, item]) => [key, withoutNulls(item)]),
    );
  }
  return value;
};
