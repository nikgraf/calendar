/**
 * Whether a native fingerprint hashed every native source, or quietly left
 * some out.
 *
 * @expo/fingerprint asks expo-modules-autolinking for the Expo modules and
 * React Native's autolinking for the community ones, and loads the app
 * config (which names the config plugins), each in a child process; when
 * one fails it returns no sources for it, with no error. A fingerprint.config.cjs that throws loads as an empty
 * config, which drops the Swift bridges (its extra sources). The hash then
 * leaves those sources out, so a change to them moves nothing: ios.yml
 * would publish a native change as an OTA update to builds that lack it,
 * and the e2e jobs would test the previous build. Each of those calls
 * adds a contents source whenever it succeeds (an autolinking call even
 * with no modules), so a missing one is the failure; the local modules and the
 * extra sources are checked by path.
 */

/** What a complete fingerprint of this app must hold. */
export interface Expected {
  /** fingerprint.config.cjs's extra sources, as its `filePath`s say. */
  readonly extraSources: ReadonlyArray<string>;
  /** Each local Expo module's native directory, as `modules/<name>/ios`. */
  readonly localModules: ReadonlyArray<string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

/** The contents source each child process adds when it succeeds. */
const CHILD_SOURCES = [
  {
    failed: 'their autolinking call failed',
    id: 'expoAutolinkingConfig:ios',
    what: 'Expo modules (expo-modules-autolinking)',
  },
  {
    failed: 'their autolinking call failed',
    id: 'rncoreAutolinkingConfig:ios',
    what: "community modules (React Native's autolinking)",
  },
  {
    failed: 'loading it failed',
    id: 'expoConfig',
    what: 'app config (app.config.js and its config plugins)',
  },
] as const;

/** A fingerprint's hash once it is known to cover every native source, or why it does not. */
export type Checked =
  | { readonly hash: string; readonly kind: 'complete' }
  | { readonly kind: 'incomplete'; readonly problems: ReadonlyArray<string> };

/** Checks `fingerprint`, the JSON `fingerprint:generate` prints. */
export const checkFingerprint = (fingerprint: unknown, expected: Expected): Checked => {
  if (
    !isRecord(fingerprint) ||
    !isString(fingerprint['hash']) ||
    fingerprint['hash'] === '' ||
    !Array.isArray(fingerprint['sources'])
  ) {
    return { kind: 'incomplete', problems: ['the fingerprint has no hash or no sources'] };
  }
  const sources = fingerprint['sources'].filter(isRecord);
  const ids = new Set(sources.map((source) => source['id']).filter(isString));
  const paths = new Set(sources.map((source) => source['filePath']).filter(isString));
  const problems = [
    ...CHILD_SOURCES.filter(({ id }) => !ids.has(id)).map(
      ({ failed, id, what }) => `no ${what}: the ${id} source is missing, so ${failed}`,
    ),
    ...expected.localModules
      .filter((path) => !paths.has(path))
      .map((path) => `the local module ${path} is not hashed`),
    ...expected.extraSources
      .filter((path) => !paths.has(path))
      .map((path) => `the extra source ${path} (fingerprint.config.cjs) is not hashed`),
  ];
  return problems.length > 0
    ? { kind: 'incomplete', problems }
    : { hash: fingerprint['hash'], kind: 'complete' };
};

/** The `filePath` of each of a fingerprint config's `extraSources`. */
export const extraSourcePaths = (config: unknown): ReadonlyArray<string> => {
  const sources = isRecord(config) ? config['extraSources'] : undefined;
  return Array.isArray(sources)
    ? sources.flatMap((source) =>
        isRecord(source) && isString(source['filePath']) ? [source['filePath']] : [],
      )
    : [];
};
