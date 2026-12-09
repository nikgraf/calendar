import { Effect, Schema } from 'effect';

/**
 * A query's rows, decoded with `row` rather than asserted by a type
 * argument on `sql` (Effect's `sql-tagged-row-type-to-sql-schema` rule):
 * `sql\`SELECT …\`.pipe(rowsOf(AccountRow))`. A row that fails its own
 * schema was written by this app or its migrations, so it is a defect,
 * not a failure a caller handles: the error types stay `SqlError`.
 */
export const rowsOf =
  <S extends Schema.Constraint & { readonly DecodingServices: never }>(row: S) =>
  <E, R>(
    rows: Effect.Effect<ReadonlyArray<unknown>, E, R>,
  ): Effect.Effect<ReadonlyArray<S['Type']>, E, R> => {
    const decode = Schema.decodeUnknownEffect(Schema.Array(row));
    return Effect.flatMap(rows, (raw) => Effect.orDie(decode(raw)));
  };
