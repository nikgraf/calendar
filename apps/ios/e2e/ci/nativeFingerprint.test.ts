import { describe, expect, it } from 'vite-plus/test';
import { checkFingerprint, diffSources, extraSourcePaths } from './nativeFingerprint.ts';

const expected = {
  extraSources: ['../../packages/reminders/swift'],
  localModules: ['modules/solunivo-reminders/ios'],
};

/** A fingerprint as `fingerprint:generate` prints it, trimmed to the sources the check reads. */
const fingerprint = (
  drop: ReadonlyArray<string> = [],
): { readonly hash: string; readonly sources: ReadonlyArray<Record<string, unknown>> } => ({
  hash: 'aee210b2',
  sources: [
    { id: 'expoConfig', reasons: ['expoConfig'], type: 'contents' },
    { filePath: 'assets/icon-dev.png', reasons: ['expoConfigExternalFile'], type: 'file' },
    { id: 'expoAutolinkingConfig:ios', reasons: ['expoAutolinkingIos'], type: 'contents' },
    { filePath: 'modules/solunivo-reminders/ios', reasons: ['expoAutolinkingIos'], type: 'dir' },
    { id: 'rncoreAutolinkingConfig:ios', reasons: ['rncoreAutolinkingIos'], type: 'contents' },
    { filePath: '../../packages/reminders/swift', reasons: ['native-bridge'], type: 'dir' },
  ].filter((source) => !drop.includes(source.id ?? source.filePath)),
});

describe('checkFingerprint', () => {
  it('passes the hash of a fingerprint that holds every native source', () => {
    expect(checkFingerprint(fingerprint(), expected)).toEqual({
      hash: 'aee210b2',
      kind: 'complete',
    });
  });

  it('refuses one whose Expo autolinking call failed', () => {
    // What @expo/fingerprint returns then: neither the config nor any module.
    const checked = checkFingerprint(
      fingerprint(['expoAutolinkingConfig:ios', 'modules/solunivo-reminders/ios']),
      expected,
    );
    expect(checked.kind === 'incomplete' && checked.problems).toEqual([
      'no Expo modules (expo-modules-autolinking): the expoAutolinkingConfig:ios source is missing, so their autolinking call failed',
      'the local module modules/solunivo-reminders/ios is not hashed',
    ]);
  });

  it('refuses one whose React Native autolinking call failed', () => {
    const checked = checkFingerprint(fingerprint(['rncoreAutolinkingConfig:ios']), expected);
    expect(checked.kind === 'incomplete' && checked.problems).toEqual([
      "no community modules (React Native's autolinking): the rncoreAutolinkingConfig:ios source is missing, so their autolinking call failed",
    ]);
  });

  it('refuses one whose app config did not load (no config plugins either)', () => {
    // A third child process; an app.config.js that throws there (an
    // unknown APP_VARIANT) drops the config and every plugin file.
    const checked = checkFingerprint(fingerprint(['expoConfig', 'assets/icon-dev.png']), expected);
    expect(checked.kind === 'incomplete' && checked.problems).toEqual([
      'no app config (app.config.js and its config plugins): the expoConfig source is missing, so loading it failed',
    ]);
  });

  it('refuses one that left out a local module', () => {
    const checked = checkFingerprint(fingerprint(['modules/solunivo-reminders/ios']), expected);
    expect(checked.kind === 'incomplete' && checked.problems).toEqual([
      'the local module modules/solunivo-reminders/ios is not hashed',
    ]);
  });

  it('refuses one without the config’s extra sources (a config that threw loads as empty)', () => {
    const checked = checkFingerprint(fingerprint(['../../packages/reminders/swift']), expected);
    expect(checked.kind === 'incomplete' && checked.problems).toEqual([
      'the extra source ../../packages/reminders/swift (fingerprint.config.cjs) is not hashed',
    ]);
  });

  it('refuses anything that is not a fingerprint', () => {
    for (const value of [undefined, 'aee210b2', { hash: '', sources: [] }, { hash: 'aee210b2' }]) {
      expect(checkFingerprint(value, expected).kind).toBe('incomplete');
    }
  });
});

describe('extraSourcePaths', () => {
  it("reads the paths of the app's own config", async () => {
    // The real file: the check must expect what the config adds.
    const config: unknown = await import('../../fingerprint.config.cjs');
    const paths = extraSourcePaths(isDefault(config) ? config.default : config);
    expect(paths).toContain('../../packages/reminders/swift');
    expect(paths.length).toBeGreaterThan(1);
  });

  it('reads none from a config without extra sources', () => {
    expect(extraSourcePaths({})).toEqual([]);
    expect(extraSourcePaths(undefined)).toEqual([]);
  });
});

const isDefault = (value: unknown): value is { readonly default: unknown } =>
  typeof value === 'object' && value !== null && 'default' in value;

/** A directory source (a path) or generated contents (an id), as the fingerprint lists them. */
const source = (name: string, hash: string, reasons: ReadonlyArray<string>) =>
  name.includes('/')
    ? { filePath: name, hash, reasons, type: 'dir' }
    : { filePath: null, hash, id: name, reasons, type: 'contents' };

describe('diffSources', () => {
  it('names each source the head adds, drops or hashes differently', () => {
    const base = {
      hash: 'base',
      sources: [
        source('expoConfig', 'a1', ['expoConfig']),
        source('modules/solunivo-geo/ios', 'b1', ['expoAutolinkingIos']),
        source('../../node_modules/llama.rn', 'c1', ['rncoreAutolinkingIos']),
      ],
    };
    const head = {
      hash: 'head',
      sources: [
        // Generated contents go by their id: an app config change.
        source('expoConfig', 'a2', ['expoConfig']),
        source('modules/solunivo-geo/ios', 'b2', ['expoAutolinkingIos']),
        // A source two reasons hold is listed with each once.
        source('../../node_modules/expo-maps', 'd1', [
          'expoAutolinkingIos',
          'expoConfigPlugins',
          'expoConfigPlugins',
        ]),
      ],
    };
    expect(diffSources(base, head)).toEqual([
      {
        change: 'added',
        name: '../../node_modules/expo-maps',
        reasons: ['expoAutolinkingIos', 'expoConfigPlugins'],
      },
      { change: 'removed', name: '../../node_modules/llama.rn', reasons: ['rncoreAutolinkingIos'] },
      { change: 'changed', name: 'expoConfig', reasons: ['expoConfig'] },
      { change: 'changed', name: 'modules/solunivo-geo/ios', reasons: ['expoAutolinkingIos'] },
    ]);
  });

  it('skips a source Expo leaves out of the hash', () => {
    // A gitignored `ios` folder from a local prebuild, which a base export lacks.
    const base = { hash: 'same', sources: [source('expoConfig', 'a1', ['expoConfig'])] };
    const head = {
      hash: 'same',
      sources: [
        ...base.sources,
        { filePath: 'ios', hash: null, reasons: ['bareNativeDir'], type: 'dir' },
      ],
    };
    expect(diffSources(base, head)).toEqual([]);
  });

  it('finds nothing between equal fingerprints', () => {
    const fingerprint = { hash: 'same', sources: [source('expoConfig', 'a1', ['expoConfig'])] };
    expect(diffSources(fingerprint, structuredClone(fingerprint))).toEqual([]);
  });
});
