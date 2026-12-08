/**
 * The desktop app's releases on GitHub, which the packaged app updates
 * itself from (apps/desktop/electron/updater/): what CI's `desktop-build`
 * and `desktop-release` jobs compute, kept pure so the gate tests it. The
 * CLI is `scripts/desktop-release.ts`; docs/distribution.md → Releases
 * says how the pieces fit.
 *
 * - Production is release `v<version>`, marked latest, made when a push
 *   to main bumps the version in apps/desktop/package.json.
 * - Beta is the one rolling prerelease `beta`: every desktop push to main
 *   adds its zip, replaces `RELEASES.json` and drops all but the newest
 *   zips.
 */

/** Matches a plain release version, the base a Beta version builds on. */
const PLAIN_VERSION = /^\d+\.\d+\.\d+$/u;

/**
 * A Beta build's version: the app's own, then `-beta.` and the number of
 * commits on main, which only grows. Squirrel compares versions part by
 * part as numbers (docs/platform-notes.md → Electron), so each push's
 * Beta is newer than the last, and a bump starts over above all of them.
 */
export const betaVersion = (base: string, commits: number): string => {
  if (!PLAIN_VERSION.test(base)) {
    throw new Error(`apps/desktop/package.json's version must be X.Y.Z, not ${base}`);
  }
  if (!Number.isInteger(commits) || commits < 1) {
    throw new Error(`the commit count must be a positive whole number, not ${String(commits)}`);
  }
  return `${base}-beta.${String(commits)}`;
};

/**
 * The zip a release carries for this variant and version. No space, which
 * GitHub would turn into a dot, and no `-darwin`, `-mac` or `-osx`: the
 * 0.1.0 builds still ask update.electronjs.org every hour, which hands a
 * Mac any zip of the latest release named so, and a release would move
 * them into a new, empty profile without the switch the docs ask for
 * (docs/distribution.md → Installing).
 */
export const zipName = (variant: 'beta' | 'production', version: string): string =>
  `${variant === 'beta' ? 'Solunivo-Beta' : 'Solunivo'}-${version}-arm64.zip`;

/**
 * How many commits a Beta's version counts: main's, up to where HEAD
 * leaves it. A manual run builds a branch, and counting the branch's own
 * commits too would number it above main's next Betas, so the build
 * would take none of them until main caught up. `git` runs a git command
 * and gives its output, or nothing when it fails (no origin/main: then
 * HEAD's own count).
 */
export const betaCommitCount = (
  git: (args: ReadonlyArray<string>) => string | undefined,
): number => {
  const base = git(['merge-base', 'HEAD', 'origin/main']) ?? 'HEAD';
  return Number(git(['rev-list', '--count', base]));
};

/**
 * `pub_date` as the probe saw Squirrel read it: seconds, no milliseconds,
 * and the zone as `+00:00`.
 */
const squirrelDate = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/u, '+00:00');

/**
 * `RELEASES.json`, Squirrel.Mac's JSON feed: the version to be on, and
 * where its zip is. The release's name is its version, which the app
 * shows as the version that is ready.
 */
export const releaseManifest = ({
  date,
  notes,
  url,
  version,
}: {
  readonly date: Date;
  readonly notes: string;
  readonly url: string;
  readonly version: string;
}): string =>
  `${JSON.stringify(
    {
      currentRelease: version,
      releases: [
        {
          updateTo: { name: version, notes, pub_date: squirrelDate(date), url },
          version,
        },
      ],
    },
    null,
    2,
  )}\n`;

const BETA_ZIP = /^Solunivo-Beta-(\d+)\.(\d+)\.(\d+)-beta\.(\d+)-arm64\.zip$/u;

/** A Beta zip's version as four numbers, which order it: X, Y, Z, then the Beta number. */
const betaParts = (name: string): ReadonlyArray<number> =>
  (BETA_ZIP.exec(name) ?? []).slice(1).map(Number);

const compareParts = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
  for (const [index, part] of a.entries()) {
    const other = b[index] ?? 0;
    if (part !== other) {
      return part - other;
    }
  }
  return 0;
};

/**
 * Whether `candidate` is newer than `current`, their numbers compared
 * part by part as Squirrel does. Two pushes' runs can finish out of
 * order: the older one must not put its version back into the feed.
 */
export const isNewerVersion = (candidate: string, current: string): boolean =>
  compareParts(numbersOf(candidate), numbersOf(current)) > 0;

const numbersOf = (version: string): ReadonlyArray<number> =>
  (version.match(/\d+/gu) ?? []).map(Number);

/**
 * What the release job does with Solunivo at `version`, from what GitHub
 * holds now: `existing` is the release `v<version>` (`gh release create`
 * makes a draft, uploads, then publishes, so a draft is a run cut short),
 * `latest` the version of the release marked latest. A published release
 * is done. A version that is not newer than the latest is never
 * published: a rerun of an old run would mark it latest and move
 * production's feed back.
 */
export const productionPublish = ({
  existing,
  latest,
  version,
}: {
  readonly existing: 'draft' | 'none' | 'published';
  readonly latest: string | undefined;
  readonly version: string;
}): 'publish' | 'replaceDraft' | 'skip' => {
  if (existing === 'published') {
    return 'skip';
  }
  if (latest !== undefined && !isNewerVersion(version, latest)) {
    return 'skip';
  }
  return existing === 'draft' ? 'replaceDraft' : 'publish';
};

/**
 * Whether a push to main builds and releases Solunivo at `now`, the
 * version in apps/desktop/package.json at the pushed commit. The release
 * marked latest decides, not the push's diff: GitHub replaces a run that
 * waits in main's concurrency group with the next push's, so the run of
 * the push that bumped the version may never run. Before the first
 * release there is nothing to compare with, and only the push that
 * changes the version (from `was`, at the commit before) releases it, so
 * no release appears until a version is bumped on purpose.
 */
export const releasesProduction = ({
  latest,
  now,
  tagExists,
  was,
}: {
  readonly latest: string | undefined;
  readonly now: string | undefined;
  readonly tagExists: boolean;
  readonly was: string | undefined;
}): boolean => {
  if (now === undefined || tagExists) {
    return false;
  }
  if (latest === undefined) {
    return was !== undefined && now !== was;
  }
  return isNewerVersion(now, latest);
};

/**
 * The Beta zips to delete from the `beta` release: all but the `keep`
 * newest. The one before the newest stays, so a download that began just
 * before this push still finds its zip. Other assets are left alone.
 */
export const betaZipsToDelete = (
  assets: ReadonlyArray<string>,
  keep: number,
): ReadonlyArray<string> =>
  assets
    .filter((name) => BETA_ZIP.test(name))
    .toSorted((a, b) => compareParts(betaParts(b), betaParts(a)))
    .slice(keep);

/**
 * The CHANGELOG.md section of `version` (its body, without the heading),
 * or undefined when there is none: production's release notes.
 */
export const changelogSection = (changelog: string, version: string): string | undefined => {
  const lines = changelog.split('\n');
  const start = lines.findIndex(
    (line) => line === `## ${version}` || line.startsWith(`## ${version} `),
  );
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const body = lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join('\n')
    .trim();
  return body === '' ? undefined : body;
};
