import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import type { OxlintConfig } from 'vite-plus/lint';
import config from '../vite.config.ts';

/**
 * The Effect language service (`@effect/tsgo` as a language server: an
 * editor's and Claude Code's, and the Effect-patched `tsc` of Codex's hook)
 * reads its rules from
 * the `@effect/language-service` plugin in `tsconfig.base.json` (repeated
 * in `apps/ios/tsconfig.json`, which extends Expo's base); `vp check`
 * reads them from the lint config in `vite.config.ts`. The lint config is
 * the source: the plugin turns on exactly the Effect rules it holds as
 * errors, with the same per-file overrides, and turns off every rule the
 * service would run by default that the lint leaves off. So an edit shows
 * the errors `pnpm check` would fail on, and nothing it passes.
 */
const root = join(import.meta.dirname, '..');

type Severity = 'error' | 'off';
type SeverityMap = Record<string, Severity>;
type RuleConfig = NonNullable<OxlintConfig['rules']>[string];

interface PluginOverride {
  readonly include: ReadonlyArray<string>;
  readonly options: { readonly diagnosticSeverity: SeverityMap };
}

interface Plugin {
  readonly diagnosticSeverity?: SeverityMap;
  readonly name: string;
  readonly overrides?: ReadonlyArray<PluginOverride>;
}

/** Each rule the service knows, by its own (camelCase) name, with its default severity. */
const serviceRules = (): ReadonlyMap<string, string> => {
  const schema = JSON.parse(
    readFileSync(join(root, 'node_modules/@effect/tsgo/schema.json'), 'utf8'),
  ) as {
    definitions: {
      effectLanguageServicePluginDiagnosticSeverityDefinition: {
        properties: Record<string, { default: string }>;
      };
    };
  };
  return new Map(
    Object.entries(
      schema.definitions.effectLanguageServicePluginDiagnosticSeverityDefinition.properties,
    ).map(([rule, { default: severity }]) => [rule, severity]),
  );
};

const PREFIX = 'effecttsgo/';

/** `effecttsgo/crypto-random-uuid-in-effect` → `cryptoRandomUUIDInEffect`, the service's spelling. */
const serviceName = (lintRule: string, known: ReadonlyMap<string, string>): string => {
  const folded = lintRule.slice(PREFIX.length).replaceAll('-', '').toLowerCase();
  const name = [...known.keys()].find((rule) => rule.toLowerCase() === folded);
  if (name === undefined) {
    throw new Error(`${lintRule} is no rule of @effect/tsgo's schema`);
  }
  return name;
};

const levelOf = (setting: RuleConfig): Severity => {
  const level = Array.isArray(setting) ? (setting[0] as unknown) : setting;
  return level === 'error' || level === 2 ? 'error' : 'off';
};

/** The Effect rules a lint config block sets, in the service's names. */
const effectRules = (
  rules: OxlintConfig['rules'],
  known: ReadonlyMap<string, string>,
): ReadonlyArray<readonly [string, Severity]> =>
  Object.entries(rules ?? {})
    .filter(([rule]) => rule.startsWith(PREFIX))
    .map(([rule, setting]) => [serviceName(rule, known), levelOf(setting)]);

/**
 * A lint `files` glob (from the repository root) as the service matches it
 * in the tsconfig that declares the plugin, whose folder its globs start
 * from: one pattern per brace alternative, a trailing `**` reaching the
 * files below it, and a path rebased onto that folder (a path outside it
 * matches nothing there and is left out).
 */
const serviceGlobs = (glob: string, folder: string): ReadonlyArray<string> => {
  const braces = /\{([^}]*)\}/.exec(glob);
  if (braces !== null) {
    return (braces[1] ?? '')
      .split(',')
      .flatMap((choice) => serviceGlobs(glob.replace(braces[0], choice), folder));
  }
  const files = glob.endsWith('/**') ? `${glob}/*` : glob;
  if (folder === '' || files.startsWith('**/')) {
    return [files];
  }
  return files.startsWith(`${folder}/`) ? [files.slice(folder.length + 1)] : [];
};

/**
 * The plugin block the lint config calls for in the tsconfig at `folder`
 * (from the repository root; '' for the root).
 */
const expectedPlugin = (folder: string): Plugin => {
  const known = serviceRules();
  const lint = config.lint as OxlintConfig;
  const extended = (lint.extends ?? []).filter(
    (entry): entry is OxlintConfig => typeof entry === 'object',
  );
  const levels = new Map([
    ...extended.flatMap((entry) => effectRules(entry.rules, known)),
    ...effectRules(lint.rules, known),
  ]);
  const diagnosticSeverity = Object.fromEntries(
    [...known]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .flatMap(([rule, byDefault]): ReadonlyArray<readonly [string, Severity]> => {
        if (levels.get(rule) === 'error') {
          return [[rule, 'error']];
        }
        return byDefault === 'off' ? [] : [[rule, 'off']];
      }),
  );
  const overrides = (lint.overrides ?? []).flatMap((override) => {
    const rules = effectRules(override.rules, known);
    const include = override.files.flatMap((glob) => serviceGlobs(glob, folder));
    if (rules.length === 0 || include.length === 0) {
      return [];
    }
    return [
      {
        include,
        options: { diagnosticSeverity: Object.fromEntries(rules) },
      },
    ];
  });
  return { diagnosticSeverity, name: '@effect/language-service', overrides };
};

interface Tsconfig {
  readonly compilerOptions?: { readonly plugins?: ReadonlyArray<Plugin> };
  readonly extends?: string;
}

/** A tsconfig file (whole-line comments allowed there). */
const readTsconfig = (path: string): Tsconfig =>
  JSON.parse(readFileSync(join(root, path), 'utf8').replaceAll(/^\s*\/\/.*$/gm, '')) as Tsconfig;

/**
 * The plugin a project runs and the tsconfig that declares it: its own, or
 * the one of the tsconfig it extends (a project's own `plugins` replace an
 * inherited list). A package's tsconfig (`expo/tsconfig.base.json`) has none.
 */
const effectivePlugin = (
  path: string,
): { readonly declaredIn: string; readonly plugin: Plugin | undefined } | undefined => {
  const tsconfig = readTsconfig(path);
  const plugins = tsconfig.compilerOptions?.plugins;
  if (plugins !== undefined) {
    return {
      declaredIn: path,
      plugin: plugins.find((plugin) => plugin.name === '@effect/language-service'),
    };
  }
  const parent = tsconfig.extends;
  return parent?.startsWith('.') === true
    ? effectivePlugin(join(dirname(path), parent))
    : undefined;
};

/** Every project the type checker and the language server read. */
const projects = (): ReadonlyArray<string> => {
  const listed = spawnSync('git', ['ls-files', '-z', '--', 'tsconfig.json', '**/tsconfig.json'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (listed.error !== undefined || listed.status !== 0) {
    throw new Error(`git ls-files failed: ${String(listed.error ?? listed.stderr)}`);
  }
  return listed.stdout.split('\0').filter((path) => path !== '');
};

/** An Oxlint directive that names an Effect rule: the language service cannot read it. */
const DIRECTIVE =
  /\/\/\s*(?:eslint|oxlint)-disable[^\n]*|\/\*\s*(?:eslint|oxlint)-disable[\s\S]*?\*\//g;

const oxlintDirectivesOnEffectRules = (): ReadonlyArray<string> => {
  const listed = spawnSync(
    'git',
    [
      'ls-files',
      '-z',
      '--',
      ...['ts', 'tsx'].map((extension) => `*.${extension}`),
      ...['.agents', '.claude', '.pi'].map((folder) => `:!${folder}`),
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (listed.error !== undefined || listed.status !== 0) {
    throw new Error(`git ls-files failed: ${String(listed.error ?? listed.stderr)}`);
  }
  return listed.stdout
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(root, path)))
    .flatMap((path) =>
      [...readFileSync(join(root, path), 'utf8').matchAll(DIRECTIVE)]
        // What follows ` -- ` is the reason, not a rule.
        .filter(([directive]) => (directive.split(/\s--\s/)[0] ?? '').includes(PREFIX))
        .map(([directive]) => `${path}: ${directive}`),
    );
};

describe('Effect language service', () => {
  it('runs the Effect rules the lint runs, as errors, and no others', () => {
    // On a mismatch, the expected value is the plugin block to paste into
    // the tsconfig that declares it (`tsconfig.base.json`, or
    // `apps/ios/tsconfig.json` with its globs from its own folder).
    const listed = projects();
    // apps/ios extends Expo's base, so it declares the block itself.
    expect(listed).toContain('apps/ios/tsconfig.json');
    for (const project of listed) {
      const effective = effectivePlugin(project);
      expect(effective, `${project} runs no Effect language service`).toBeDefined();
      const folder = dirname(effective?.declaredIn ?? '');
      expect(effective?.plugin, project).toEqual(expectedPlugin(folder === '.' ? '' : folder));
    }
  });

  it('is never switched off by an Oxlint directive, which it cannot read', () => {
    // `// @effect-diagnostics-next-line <rule>:off -- <reason>` is read by
    // both the lint and the language service.
    expect(oxlintDirectivesOnEffectRules()).toEqual([]);
  });
});
