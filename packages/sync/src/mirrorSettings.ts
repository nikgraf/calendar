import {
  MIRROR_STATUS_OFF,
  MirrorDefinition,
  type MirrorDefinition as Mirror,
  mirrorsIssue,
  MirrorStatus,
  normalizeMirror,
  sameMirrorSubstance,
  type MirrorCalendarRef,
  mirrorRefKey,
  type MirrorSourceRef,
} from '@calendar/core';
import { DeviceSettingsRepo } from '@calendar/db';
import { Effect, Schema, Semaphore } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

/**
 * Where mirrors live. Two device_settings rows, on purpose:
 *
 * - `mirrors`: the definitions. Portable — exported in the settings
 *   document, so the Mac and the iPhone can run the same mirror.
 * - `mirrors.local`: what is this device's own — whether a mirror runs
 *   here, how its last run went, and the bookkeeping that keeps two
 *   devices from fighting. Never exported.
 */
export const MIRRORS_KEY = 'mirrors';
export const MIRRORS_LOCAL_KEY = 'mirrors.local';

const decodeMirror = Schema.decodeUnknownEffect(MirrorDefinition);

/**
 * The stored definitions. One that no longer decodes (a zone tzdata
 * dropped, a hand edit) is skipped rather than taking the others with it.
 */
export const readMirrors: Effect.Effect<
  ReadonlyArray<Mirror>,
  SqlError,
  DeviceSettingsRepo
> = Effect.gen(function* () {
  const raw = yield* (yield* DeviceSettingsRepo).get(MIRRORS_KEY);
  if (!Array.isArray(raw)) {
    return [];
  }
  const mirrors: Array<Mirror> = [];
  for (const entry of raw) {
    const decoded = yield* decodeMirror(entry).pipe(Effect.orElseSucceed(() => undefined));
    if (decoded !== undefined) {
      mirrors.push(normalizeMirror(decoded));
    }
  }
  return mirrors;
});

export const writeMirrors = (
  mirrors: ReadonlyArray<Mirror>,
): Effect.Effect<void, SqlError, DeviceSettingsRepo> =>
  Effect.flatMap(DeviceSettingsRepo, (repo) =>
    repo.set(
      MIRRORS_KEY,
      // Canonical order, so an unchanged set writes identical text to the settings file.
      mirrors.map(normalizeMirror).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    ),
  );

/** One mirror's device-local state. */
export const MirrorLocal = Schema.Struct({
  /** When a run first wanted to remove a large share of the copies and held back. */
  brakeSince: Schema.optional(Schema.Finite),
  enabled: Schema.Boolean,
  /**
   * Writes of the last day, `keyHash:contentHash` (or `keyHash:x` for a
   * delete) → [count, last epoch ms]. The same write made a third time
   * means something keeps undoing it.
   */
  journal: Schema.optional(
    Schema.Record(Schema.String, Schema.Tuple([Schema.Finite, Schema.Finite])),
  ),
  /** The highest definition revision ever seen on this mirror's copies. */
  newestRev: Schema.optional(Schema.Finite),
  status: Schema.optional(MirrorStatus),
});
export type MirrorLocal = typeof MirrorLocal.Type;

const MirrorLocals = Schema.Record(Schema.String, MirrorLocal);
const decodeLocals = Schema.decodeUnknownEffect(MirrorLocals);

export const DEFAULT_MIRROR_LOCAL: MirrorLocal = { enabled: false };

export const readMirrorLocals: Effect.Effect<
  Readonly<Record<string, MirrorLocal>>,
  SqlError,
  DeviceSettingsRepo
> = Effect.gen(function* () {
  const raw = yield* (yield* DeviceSettingsRepo).get(MIRRORS_LOCAL_KEY);
  if (raw === null) {
    return {};
  }
  return yield* decodeLocals(raw).pipe(Effect.orElseSucceed(() => ({})));
});

export const writeMirrorLocals = (
  locals: Readonly<Record<string, MirrorLocal>>,
): Effect.Effect<void, SqlError, DeviceSettingsRepo> =>
  Effect.flatMap(DeviceSettingsRepo, (repo) => repo.set(MIRRORS_LOCAL_KEY, locals));

const mirrorsLock = Semaphore.makeUnsafe(1);

/**
 * Read-modify-write of the two rows, one at a time. Each row holds every
 * mirror, and its writers do not share a gate: a pass records its progress
 * under the mirrors' gate, a switch or a save comes straight from Settings,
 * an import from a file. A read and its write are two statements, and a
 * long transaction elsewhere (a page of a pull) lets another writer's read
 * in between them: a mirror switched off was back on with the pass's next
 * status. A leaf lock: nothing is awaited under it but these rows.
 */
const oneAtATime = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  mirrorsLock.withPermits(1)(effect);

/** Changes one mirror's local state, leaving the others as stored. */
export const updateMirrorLocal = (
  mirrorId: string,
  change: (local: MirrorLocal) => MirrorLocal,
): Effect.Effect<MirrorLocal, SqlError, DeviceSettingsRepo> =>
  oneAtATime(
    Effect.gen(function* () {
      const locals = yield* readMirrorLocals;
      const next = change(locals[mirrorId] ?? DEFAULT_MIRROR_LOCAL);
      yield* writeMirrorLocals({ ...locals, [mirrorId]: next });
      return next;
    }),
  );

export const mirrorStatusOf = (local: MirrorLocal | undefined): MirrorStatus =>
  local === undefined || !local.enabled ? MIRROR_STATUS_OFF : (local.status ?? MIRROR_STATUS_OFF);

export class MirrorSaveError extends Schema.Error<
  MirrorSaveError,
  { readonly brand: unique symbol }
>('sync/MirrorSaveError')({
  message: Schema.String,
}) {}

/**
 * The mirror as it is stored. The revision (`updatedAt`) moves only when
 * what the mirror writes changed — a rename must not make the other device
 * stand back — and never backwards.
 */
const revised = (existing: Mirror | undefined, definition: Mirror, nowMs: number): Mirror =>
  normalizeMirror({
    ...definition,
    updatedAt:
      existing !== undefined && sameMirrorSubstance(existing, definition)
        ? existing.updatedAt
        : Math.max(nowMs, (existing?.updatedAt ?? 0) + 1),
  });

/** Adds a mirror or replaces the one with its id. */
export const saveMirror = (
  definition: Mirror,
  nowMs: number,
): Effect.Effect<Mirror, MirrorSaveError | SqlError, DeviceSettingsRepo> =>
  oneAtATime(
    Effect.gen(function* () {
      const mirrors = yield* readMirrors;
      const existing = mirrors.find((mirror) => mirror.id === definition.id);
      const saved = revised(existing, definition, nowMs);
      const next = [...mirrors.filter((mirror) => mirror.id !== saved.id), saved];
      const issue = mirrorsIssue(next);
      if (issue !== undefined) {
        return yield* MirrorSaveError.make({ message: issue });
      }
      yield* writeMirrors(next);
      return saved;
    }),
  );

/** The mirrors once the calendar `from` names is called what `to` says. */
export const withCalendarRenamed = (
  mirrors: ReadonlyArray<Mirror>,
  from: MirrorCalendarRef,
  to: MirrorCalendarRef,
  nowMs: number,
): ReadonlyArray<Mirror> => {
  const key = mirrorRefKey(from);
  const renamed = <Ref extends MirrorSourceRef>(ref: Ref): MirrorCalendarRef | Ref =>
    mirrorRefKey(ref) === key ? to : ref;
  return mirrors.map((mirror) =>
    [mirror.destination, ...mirror.sources].some((ref) => mirrorRefKey(ref) === key)
      ? revised(
          mirror,
          {
            ...mirror,
            destination: renamed(mirror.destination),
            sources: mirror.sources.map(renamed),
          },
          nowMs,
        )
      : mirror,
  );
};

/** Stores `withCalendarRenamed` of the mirrors as they are now. */
export const renameMirrorCalendar = (
  from: MirrorCalendarRef,
  to: MirrorCalendarRef,
  nowMs: number,
): Effect.Effect<void, SqlError, DeviceSettingsRepo> =>
  oneAtATime(
    Effect.flatMap(readMirrors, (mirrors) =>
      writeMirrors(withCalendarRenamed(mirrors, from, to, nowMs)),
    ),
  );

/** Forgets a mirror and its local state. Its copies are the caller's business. */
export const removeMirror = (mirrorId: string): Effect.Effect<void, SqlError, DeviceSettingsRepo> =>
  oneAtATime(
    Effect.gen(function* () {
      const mirrors = yield* readMirrors;
      yield* writeMirrors(mirrors.filter((mirror) => mirror.id !== mirrorId));
      const { [mirrorId]: _gone, ...rest } = yield* readMirrorLocals;
      yield* writeMirrorLocals(rest);
    }),
  );

export interface MirrorImport {
  readonly added: ReadonlyArray<Mirror>;
  readonly next: ReadonlyArray<Mirror>;
  /** Why each mirror that was left out was. */
  readonly skipped: ReadonlyArray<string>;
  readonly updated: ReadonlyArray<Mirror>;
}

/**
 * What an imported set of mirrors changes here: a mirror this device does
 * not have is added (switched off — a device runs a mirror only once its
 * user turned it on there), one it has is replaced when the file's is
 * newer. A file that differs under the same revision was edited by hand:
 * it is taken and stamped now, so other devices notice. Nothing is ever
 * removed, and a mirror that would collide with one kept here is left out
 * and named.
 */
export const planMirrorImport = (
  current: ReadonlyArray<Mirror>,
  incoming: ReadonlyArray<Mirror>,
  nowMs: number,
): MirrorImport => {
  const added: Array<Mirror> = [];
  const updated: Array<Mirror> = [];
  const skipped: Array<string> = [];
  let next = [...current];
  for (const raw of incoming) {
    let mirror = normalizeMirror(raw);
    const existing = next.find((entry) => entry.id === mirror.id);
    if (existing !== undefined) {
      if (mirror.updatedAt < existing.updatedAt) {
        continue;
      }
      if (mirror.updatedAt === existing.updatedAt) {
        const same = sameMirrorSubstance(existing, mirror);
        if (same && existing.name === mirror.name) {
          continue;
        }
        if (!same) {
          mirror = { ...mirror, updatedAt: Math.max(nowMs, existing.updatedAt + 1) };
        }
      }
    }
    const candidate = [...next.filter((entry) => entry.id !== mirror.id), mirror];
    const issue = mirrorsIssue(candidate);
    if (issue !== undefined) {
      skipped.push(issue);
      continue;
    }
    next = candidate;
    (existing === undefined ? added : updated).push(mirror);
  }
  return { added, next, skipped, updated };
};

/**
 * Takes a file's mirrors into what is stored now, and says what that
 * changed. The import planned once before (`before`: the mirrors it read
 * then) and may have waited a minute on a permission prompt since: its
 * list is not the one to write back, or a mirror edited or deleted
 * meanwhile would return as it was. One deleted meanwhile stays deleted
 * when the file names it too.
 */
export const importMirrors = (
  incoming: ReadonlyArray<Mirror>,
  before: ReadonlyArray<Mirror>,
  nowMs: number,
): Effect.Effect<MirrorImport, SqlError, DeviceSettingsRepo> =>
  oneAtATime(
    Effect.gen(function* () {
      const stored = yield* readMirrors;
      const ids = new Set(stored.map((mirror) => mirror.id));
      const deleted = new Set(before.map((mirror) => mirror.id).filter((id) => !ids.has(id)));
      const planned = planMirrorImport(
        stored,
        incoming.filter((mirror) => !deleted.has(mirror.id)),
        nowMs,
      );
      if (planned.added.length + planned.updated.length === 0) {
        return planned;
      }
      yield* writeMirrors(planned.next);
      // Each new mirror gets an explicit "off" here, so a later edit on
      // this device does not read as "made here" and switch it on.
      const locals = yield* readMirrorLocals;
      yield* writeMirrorLocals({
        ...Object.fromEntries(planned.added.map((mirror) => [mirror.id, { enabled: false }])),
        ...locals,
      });
      return planned;
    }),
  );
