#!/usr/bin/env node
/**
 * The steps of CI's desktop release (.github/workflows/ci.yml,
 * `desktop-build` and `desktop-release`); the rules are in
 * scripts/desktopRelease.ts.
 *
 *   node scripts/desktop-release.ts stamp
 *     Writes the Beta version (`<version>-beta.<commits on main up to
 *     HEAD>`) into apps/desktop/package.json and prints it. Needs the whole
 *     history and origin/main.
 *   node scripts/desktop-release.ts zip-name <beta|production> <version>
 *   node scripts/desktop-release.ts manifest <beta|production> <version> <notes>
 *     Prints RELEASES.json for that build's release.
 *   node scripts/desktop-release.ts newer <candidate> <current>
 *     Prints yes when the candidate is the newer version, no otherwise.
 *   node scripts/desktop-release.ts production <now> <was> <latest> <yes|no>
 *     Prints yes when a push to main releases Solunivo at <now>: <was> is
 *     the version at the commit before, <latest> the release marked latest
 *     (without its v), the last whether tag v<now> exists. An empty
 *     <now>, <was> or <latest> means unknown or none.
 *   node scripts/desktop-release.ts publish <version> <none|draft|published> <latest>
 *     Prints what the release job does with Solunivo at <version>, given
 *     its release on GitHub and the version marked latest (empty: none):
 *     publish, replaceDraft or skip.
 *   node scripts/desktop-release.ts notes <version>
 *     Prints the version's CHANGELOG.md section (nothing when it has none).
 *   node scripts/desktop-release.ts prune <keep>
 *     Reads the `beta` release's asset names, one a line, and prints the
 *     Beta zips to delete.
 *
 * GITHUB_REPOSITORY names the repository (nikgraf/calendar by default).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from './isRecord.ts';
import {
  betaCommitCount,
  betaVersion,
  betaZipsToDelete,
  changelogSection,
  isNewerVersion,
  productionPublish,
  releaseManifest,
  releasesProduction,
  zipName,
} from './desktopRelease.ts';

const root = join(import.meta.dirname, '..');
const repository = process.env['GITHUB_REPOSITORY'] ?? 'nikgraf/calendar';

const variantOf = (value: string | undefined): 'beta' | 'production' => {
  if (value !== 'beta' && value !== 'production') {
    throw new Error(`the variant is beta or production, not ${String(value)}`);
  }
  return value;
};

const required = (value: string | undefined, name: string): string => {
  if (value === undefined || value === '') {
    throw new Error(`missing ${name}`);
  }
  return value;
};

/** An argument that may be left empty, as undefined. */
const optional = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

const existingOf = (value: string | undefined): 'draft' | 'none' | 'published' => {
  if (value !== 'draft' && value !== 'none' && value !== 'published') {
    throw new Error(`the release is none, draft or published, not ${String(value)}`);
  }
  return value;
};

const yesNo = (value: string | undefined, name: string): boolean => {
  if (value !== 'yes' && value !== 'no') {
    throw new Error(`${name} is yes or no, not ${String(value)}`);
  }
  return value === 'yes';
};

/** A git command's output, or nothing when it fails. */
const git = (args: ReadonlyArray<string>): string | undefined => {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
};

const stamp = (): string => {
  const path = join(root, 'apps/desktop/package.json');
  const manifest: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isRecord(manifest)) {
    throw new Error(`${path} is not a JSON object`);
  }
  const base = manifest['version'];
  if (typeof base !== 'string') {
    throw new TypeError(`${path} has no version`);
  }
  const version = betaVersion(base, betaCommitCount(git));
  writeFileSync(path, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
  return version;
};

/** Where a release's zip downloads from: Beta's rolling release, or production's own tag. */
const zipUrl = (variant: 'beta' | 'production', version: string): string =>
  `https://github.com/${repository}/releases/download/${
    variant === 'beta' ? 'beta' : `v${version}`
  }/${zipName(variant, version)}`;

const run = (args: ReadonlyArray<string>): string => {
  const [command, ...rest] = args;
  switch (command) {
    case 'stamp':
      return stamp();
    case 'zip-name':
      return zipName(variantOf(rest[0]), required(rest[1], 'the version'));
    case 'manifest': {
      const variant = variantOf(rest[0]);
      const version = required(rest[1], 'the version');
      return releaseManifest({
        date: new Date(),
        notes: required(rest[2], 'the notes'),
        url: zipUrl(variant, version),
        version,
      }).trimEnd();
    }
    case 'newer':
      return isNewerVersion(required(rest[0], 'the candidate'), required(rest[1], 'the current'))
        ? 'yes'
        : 'no';
    case 'production':
      return releasesProduction({
        latest: optional(rest[2]),
        now: optional(rest[0]),
        tagExists: yesNo(rest[3], 'whether the tag exists'),
        was: optional(rest[1]),
      })
        ? 'yes'
        : 'no';
    case 'publish':
      return productionPublish({
        existing: existingOf(rest[1]),
        latest: optional(rest[2]),
        version: required(rest[0], 'the version'),
      });
    case 'notes':
      return (
        changelogSection(
          readFileSync(join(root, 'CHANGELOG.md'), 'utf8'),
          required(rest[0], 'the version'),
        ) ?? ''
      );
    case 'prune': {
      const keep = Number(required(rest[0], 'how many to keep'));
      const assets = readFileSync(0, 'utf8').split('\n').filter(Boolean);
      return betaZipsToDelete(assets, keep).join('\n');
    }
    case undefined:
    default:
      throw new Error(
        `unknown command ${String(command)} (stamp, zip-name, manifest, newer, production, publish, notes, prune)`,
      );
  }
};

const output = run(process.argv.slice(2));
if (output !== '') {
  process.stdout.write(`${output}\n`);
}
