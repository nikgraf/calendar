import { Clock, Context, Effect, Layer, Schema } from 'effect';
import { Reactivity } from 'effect/reactivity/Reactivity';
import { committedReactivity } from './committedReactivity.ts';
import { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { deviceSettingsKey } from './keys.ts';
import { DeviceSettingRow } from './rows.ts';
import { rowsOf } from './sqlRows.ts';

/**
 * Device-local key/value preferences that never sync between devices —
 * the birthday reminder settings are the first. No account guard: these
 * belong to the device, not to an account. Values are JSON; a value that
 * no longer parses reads as null so a bad row cannot wedge its feature.
 */
export interface DeviceSettingsRepoShape {
  readonly get: (key: string) => Effect.Effect<unknown, SqlError>;
  readonly set: (key: string, value: unknown) => Effect.Effect<void, SqlError>;
  /** When `key` was last written (epoch ms), or null when it never was. */
  readonly updatedAt: (key: string) => Effect.Effect<number | null, SqlError>;
}

const makeDeviceSettingsRepo: Effect.Effect<
  DeviceSettingsRepoShape,
  never,
  Reactivity | SqlClient
> = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const reactivity = yield* committedReactivity;
  return {
    get: (key) =>
      Effect.map(
        sql`SELECT * FROM device_settings WHERE key = ${key}`.pipe(rowsOf(DeviceSettingRow)),
        (rows) => {
          const row = rows[0];
          if (!row) {
            return null;
          }
          try {
            return JSON.parse(row.value) as unknown;
          } catch {
            return null;
          }
        },
      ),
    set: (key, value) =>
      reactivity.mutation(
        [deviceSettingsKey(key)],
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Effect.asVoid(sql`
            INSERT INTO device_settings (key, value, updated_at)
            VALUES (${key}, ${JSON.stringify(value)}, ${now})
            ON CONFLICT (key) DO UPDATE SET
              value = excluded.value,
              updated_at = excluded.updated_at
          `),
        ),
      ),
    updatedAt: (key) =>
      Effect.map(
        sql`SELECT updated_at FROM device_settings WHERE key = ${key}`.pipe(
          rowsOf(Schema.Struct({ updated_at: DeviceSettingRow.fields.updated_at })),
        ),
        (rows) => rows[0]?.updated_at ?? null,
      ),
  };
});

export class DeviceSettingsRepo extends Context.Service<
  DeviceSettingsRepo,
  DeviceSettingsRepoShape
>()('@calendar/db/deviceSettingsRepo') {
  static readonly layer: Layer.Layer<DeviceSettingsRepo, never, Reactivity | SqlClient> =
    Layer.effect(DeviceSettingsRepo)(makeDeviceSettingsRepo);
}
