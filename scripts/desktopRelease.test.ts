import { describe, expect, it } from 'vite-plus/test';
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

describe('betaVersion', () => {
  it('counts the commits on main after the app’s version', () => {
    expect(betaVersion('0.2.0', 531)).toBe('0.2.0-beta.531');
  });

  it('refuses a base that is itself a prerelease, and a count that is not one', () => {
    expect(() => betaVersion('0.2.0-beta.1', 5)).toThrow(/X\.Y\.Z/u);
    expect(() => betaVersion('0.2.0', 0)).toThrow(/positive/u);
    expect(() => betaVersion('0.2.0', Number.NaN)).toThrow(/positive/u);
  });
});

describe('zipName', () => {
  it('has no space in Beta’s name, which GitHub would turn into a dot', () => {
    expect(zipName('beta', '0.2.0-beta.531')).toBe('Solunivo-Beta-0.2.0-beta.531-arm64.zip');
    expect(zipName('production', '0.2.0')).toBe('Solunivo-0.2.0-arm64.zip');
  });

  it('names no platform, so update.electronjs.org never hands a release to a 0.1.0 build', () => {
    // What update.electronjs.org serves a Mac (its src/asset-platform.ts).
    // The 0.1.0 builds still ask it every hour, and a release would move
    // them into an empty profile without the switch the docs ask for.
    const servedToMacs = /.*-(mac|darwin|osx).*\.zip$/iu;
    expect(servedToMacs.test(zipName('production', '0.2.0'))).toBe(false);
    expect(servedToMacs.test(zipName('beta', '0.2.0-beta.531'))).toBe(false);
  });
});

/** A git that answers the commands it knows and fails the rest. */
const fakeGit =
  (answers: Readonly<Record<string, string | undefined>>) =>
  (args: ReadonlyArray<string>): string | undefined =>
    answers[args.join(' ')];

describe('betaCommitCount', () => {
  it('counts main’s commits up to where a branch leaves it', () => {
    expect(
      betaCommitCount(
        fakeGit({ 'merge-base HEAD origin/main': 'abc123', 'rev-list --count abc123': '531' }),
      ),
    ).toBe(531);
  });

  it('counts HEAD’s commits where there is no origin/main', () => {
    expect(betaCommitCount(fakeGit({ 'rev-list --count HEAD': '12' }))).toBe(12);
  });
});

describe('releaseManifest', () => {
  it('is Squirrel’s JSON feed, its date in whole seconds', () => {
    const manifest = JSON.parse(
      releaseManifest({
        date: new Date('2026-12-08T10:11:12.345Z'),
        notes: 'Built from abc1234.',
        url: 'https://github.com/nikgraf/calendar/releases/download/beta/x.zip',
        version: '0.2.0-beta.531',
      }),
    ) as unknown;
    expect(manifest).toEqual({
      currentRelease: '0.2.0-beta.531',
      releases: [
        {
          updateTo: {
            name: '0.2.0-beta.531',
            notes: 'Built from abc1234.',
            pub_date: '2026-12-08T10:11:12+00:00',
            url: 'https://github.com/nikgraf/calendar/releases/download/beta/x.zip',
          },
          version: '0.2.0-beta.531',
        },
      ],
    });
  });
});

describe('betaZipsToDelete', () => {
  it('keeps the newest zips by version, numbers compared as numbers', () => {
    expect(
      betaZipsToDelete(
        [
          'RELEASES.json',
          'Solunivo-Beta-0.2.0-beta.99-arm64.zip',
          'Solunivo-Beta-0.2.0-beta.100-arm64.zip',
          'Solunivo-Beta-0.2.0-beta.101-arm64.zip',
          'Solunivo-Beta-0.1.0-beta.98-arm64.zip',
        ],
        2,
      ),
    ).toEqual(['Solunivo-Beta-0.2.0-beta.99-arm64.zip', 'Solunivo-Beta-0.1.0-beta.98-arm64.zip']);
  });

  it('puts a bumped version above every earlier Beta number', () => {
    expect(
      betaZipsToDelete(
        ['Solunivo-Beta-0.1.0-beta.600-arm64.zip', 'Solunivo-Beta-0.2.0-beta.601-arm64.zip'],
        1,
      ),
    ).toEqual(['Solunivo-Beta-0.1.0-beta.600-arm64.zip']);
  });

  it('leaves assets it does not recognise', () => {
    expect(betaZipsToDelete(['notes.txt', 'Solunivo-0.2.0-arm64.zip'], 0)).toEqual([]);
  });
});

describe('isNewerVersion', () => {
  it('compares the numbers part by part', () => {
    expect(isNewerVersion('0.2.0-beta.10', '0.2.0-beta.9')).toBe(true);
    expect(isNewerVersion('0.2.0-beta.9', '0.2.0-beta.10')).toBe(false);
    expect(isNewerVersion('0.2.0-beta.9', '0.2.0-beta.9')).toBe(false);
    expect(isNewerVersion('0.3.0-beta.11', '0.2.0-beta.12')).toBe(true);
  });
});

describe('releasesProduction', () => {
  it('releases a version newer than the release marked latest, even after the bump’s own run never ran', () => {
    // GitHub replaces a waiting run with a newer one, so the push after a
    // bump may be the first to see it: its diff no longer changes the version.
    expect(
      releasesProduction({ latest: '0.2.0', now: '0.3.0', tagExists: false, was: '0.3.0' }),
    ).toBe(true);
    expect(
      releasesProduction({ latest: '0.2.0', now: '0.3.0', tagExists: false, was: '0.2.0' }),
    ).toBe(true);
  });

  it('releases nothing at the latest version, below it, or when its tag exists', () => {
    expect(
      releasesProduction({ latest: '0.3.0', now: '0.3.0', tagExists: false, was: '0.2.0' }),
    ).toBe(false);
    expect(
      releasesProduction({ latest: '0.3.0', now: '0.2.9', tagExists: false, was: '0.3.0' }),
    ).toBe(false);
    expect(
      releasesProduction({ latest: '0.2.0', now: '0.3.0', tagExists: true, was: '0.2.0' }),
    ).toBe(false);
  });

  it('before the first release, releases only on the push that changes the version', () => {
    expect(
      releasesProduction({ latest: undefined, now: '0.1.0', tagExists: false, was: '0.1.0' }),
    ).toBe(false);
    expect(
      releasesProduction({ latest: undefined, now: '0.2.0', tagExists: false, was: '0.1.0' }),
    ).toBe(true);
    expect(
      releasesProduction({ latest: undefined, now: '0.2.0', tagExists: false, was: undefined }),
    ).toBe(false);
  });

  it('releases nothing when the pushed version could not be read', () => {
    expect(
      releasesProduction({ latest: '0.2.0', now: undefined, tagExists: false, was: '0.2.0' }),
    ).toBe(false);
  });
});

describe('productionPublish', () => {
  it('publishes a new version above the release marked latest, or the first one', () => {
    expect(productionPublish({ existing: 'none', latest: '0.2.0', version: '0.3.0' })).toBe(
      'publish',
    );
    expect(productionPublish({ existing: 'none', latest: undefined, version: '0.2.0' })).toBe(
      'publish',
    );
  });

  it('makes a draft that an interrupted run left behind again', () => {
    expect(productionPublish({ existing: 'draft', latest: '0.2.0', version: '0.3.0' })).toBe(
      'replaceDraft',
    );
  });

  it('leaves a published release alone', () => {
    expect(productionPublish({ existing: 'published', latest: '0.3.0', version: '0.3.0' })).toBe(
      'skip',
    );
  });

  it('never moves the feed back when an old run is rerun after a newer release', () => {
    expect(productionPublish({ existing: 'none', latest: '0.3.0', version: '0.2.0' })).toBe('skip');
    expect(productionPublish({ existing: 'draft', latest: '0.3.0', version: '0.2.0' })).toBe(
      'skip',
    );
  });
});

describe('changelogSection', () => {
  const changelog = [
    '# Changelog',
    '',
    '## Unreleased',
    '',
    'Soon.',
    '',
    '## 0.2.0 — 2026-12-20',
    '',
    'Updates itself.',
    '',
    '## 0.1.0 — 2026-09-10',
    '',
    'First numbered version.',
    '',
  ].join('\n');

  it('takes the version’s section, without its heading', () => {
    expect(changelogSection(changelog, '0.2.0')).toBe('Updates itself.');
    expect(changelogSection(changelog, '0.1.0')).toBe('First numbered version.');
  });

  it('has none for a version the changelog does not name', () => {
    expect(changelogSection(changelog, '0.3.0')).toBeUndefined();
    expect(changelogSection(changelog, '0.1')).toBeUndefined();
  });
});
