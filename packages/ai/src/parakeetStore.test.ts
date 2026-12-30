import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { NetworkReading } from './assistantModel.ts';
import { MOBILE_OFFER_MS } from './mobileOffer.ts';
import type { ParakeetChoice, PhraseRecogniser } from './parakeetModel.ts';
import { createParakeetStore, ParakeetNeedsWifi, type ParakeetPort } from './parakeetStore.ts';

const WIFI: NetworkReading = { constrained: false, expensive: false, satisfied: true };
const MOBILE: NetworkReading = { constrained: false, expensive: true, satisfied: true };

/** A port whose download finishes or fails when the test says, and whose network moves. */
const fakePort = (
  start: { choice?: ParakeetChoice; here?: boolean; path?: NetworkReading } = {},
) => {
  let here = start.here ?? false;
  let path = start.path ?? WIFI;
  let active = true;
  let choice = start.choice;
  const uses: Array<string> = [];
  const people: Array<ReadonlyArray<string>> = [];
  const pathListeners = new Set<(path: NetworkReading) => void>();
  let finish: ((ok: boolean) => void) | undefined;
  let progress: ((fraction: number) => void) | undefined;
  let downloads = 0;
  let prepared = 0;
  const port: ParakeetPort = {
    active: () => active,
    cancel: () => finish?.(false),
    download: (onProgress) => {
      downloads += 1;
      progress = onProgress;
      return new Promise((resolve, reject) => {
        finish = (ok) => {
          finish = undefined;
          if (ok) {
            here = true;
            resolve();
          } else {
            reject(new Error('The network connection was lost.'));
          }
        };
      });
    },
    files: async () => ({ bytes: here ? 712_000_000 : 0, here }),
    network: {
      path: () => path,
      subscribe: (listener) => {
        pathListeners.add(listener);
        return () => pathListeners.delete(listener);
      },
    },
    prepare: async () => {
      prepared += 1;
    },
    readChoice: async () => choice,
    remove: async () => {
      here = false;
    },
    use: async (on, vocabulary, names) => {
      uses.push(`${String(on)} [${vocabulary.join(', ')}]`);
      people.push(names);
    },
    writeChoice: async (next) => {
      choice = next;
    },
  };
  return {
    background: () => {
      active = false;
    },
    cancelLate: () => {
      const cancelled = finish;
      finish = undefined;
      setTimeout(() => cancelled?.(false), 5);
    },
    choice: () => choice,
    downloads: () => downloads,
    finish: async (ok: boolean) => {
      finish?.(ok);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    foreground: () => {
      active = true;
    },
    /** The download under way ends now, without a turn of the timers. */
    land: (ok: boolean) => finish?.(ok),
    moveTo: (next: NetworkReading) => {
      path = next;
      for (const listener of pathListeners) {
        listener(next);
      }
    },
    people,
    port,
    prepared: () => prepared,
    progress: (fraction: number) => progress?.(fraction),
    uses,
  };
};

/**
 * A port of a build that can read with Cohere too: each recogniser has its
 * own files, and a download fetches the one that reads.
 */
const choosingPort = (start: {
  choice?: ParakeetChoice;
  here?: ReadonlyArray<PhraseRecogniser>;
  /** The language dictation listens in; without one, as the fixtures are. */
  language?: string;
  path?: NetworkReading;
}) => {
  const fake = fakePort({
    ...(start.choice === undefined ? {} : { choice: start.choice }),
    ...(start.path === undefined ? {} : { path: start.path }),
  });
  const here = new Set<PhraseRecogniser>(start.here);
  const told: Array<PhraseRecogniser> = [];
  let reads: PhraseRecogniser = 'parakeet';
  let { language } = start;
  const port: ParakeetPort = {
    ...fake.port,
    download: async (onProgress, wifiOnly) => {
      const wanted = reads;
      await fake.port.download(onProgress, wifiOnly);
      here.add(wanted);
    },
    files: async () => ({ bytes: here.has(reads) ? 609_000_000 : 0, here: here.has(reads) }),
    language: () => language,
    recogniser: async (name) => {
      told.push(name);
      reads = name;
    },
    remove: async () => {
      here.clear();
    },
  };
  return {
    ...fake,
    has: (name: PhraseRecogniser) => here.has(name),
    port,
    /** Dictation listens in another language from now on. */
    speaks: (next: string) => {
      language = next;
    },
    /** iOS empties the caches, where the files live. */
    purge: () => here.clear(),
    told,
  };
};

type Held = 'files' | 'recogniser' | 'writeChoice';

/**
 * A port whose calls of one kind take effect at once and answer when the
 * test lets them: the wait in which something else the person asked for
 * can run.
 */
const holding = (port: ParakeetPort) => {
  let hold: Held | undefined;
  const waiting: Array<() => void> = [];
  const answer = <A>(name: Held, made: Promise<A>): Promise<A> =>
    hold === name
      ? new Promise((resolve) => {
          waiting.push(() => resolve(made));
        })
      : made;
  const wifiOnly: Array<boolean> = [];
  const held: ParakeetPort = {
    ...port,
    download: (onProgress, wifi) => {
      wifiOnly.push(wifi);
      return port.download(onProgress, wifi);
    },
    files: () => answer('files', port.files()),
    recogniser: (name) => answer('recogniser', port.recogniser?.(name) ?? Promise.resolve()),
    writeChoice: (choice) => answer('writeChoice', port.writeChoice(choice)),
  };
  return {
    /** Calls of this kind made from now on wait; none do after `undefined`. */
    hold: (name: Held | undefined) => {
      hold = name;
    },
    port: held,
    /** The calls waiting now answer. */
    release: () => {
      for (const go of waiting.splice(0)) {
        go();
      }
    },
    wifiOnly,
  };
};

/** Parakeet reads, with its files here, on a build that has both. */
const PARAKEET_HERE = {
  files: { bytes: 609_000_000, kind: 'ready' },
  on: true,
  recogniser: 'parakeet',
};

/** What a person can do to the speech model, in any order: the steps of the test below. */
const STEPS = [
  'cohere',
  'parakeet',
  'download',
  'arrive',
  'off',
  'on',
  'delete',
  'swedish',
] as const;
type Step = (typeof STEPS)[number];

/** Lets everything already asked for run on, without a timer: many orders stay quick. */
const settle = async () => {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
};

/** Every order of `length` steps. */
const orders = (length: number): ReadonlyArray<ReadonlyArray<Step>> =>
  length === 0
    ? [[]]
    : orders(length - 1).flatMap((order) => STEPS.map((step) => [...order, step]));

/** Lets the store's awaits run: a choice written, a download begun. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('createParakeetStore', () => {
  it('starts on with nothing asked for, and reads with Parakeet once it is here', async () => {
    const fake = fakePort();
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true });
    expect(fake.downloads()).toBe(0);
    await store.vocabulary(['Thomas Karpfeneder']);
    expect(fake.uses.at(-1)).toBe('false []');

    const asked = store.download('wifi');
    await tick();
    fake.progress(0.5);
    expect(store.getState().files).toEqual({ kind: 'downloading', progress: 0.5 });
    await fake.finish(true);
    await asked;
    expect(store.getState().files).toEqual({ bytes: 712_000_000, kind: 'ready' });
    expect(fake.uses.at(-1)).toBe('true [Thomas Karpfeneder]');
  });

  it('waits for Wi-Fi on mobile data, and goes on there or once mobile data is allowed', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const fake = fakePort({ path: MOBILE });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.download('wifi');
    expect(store.getState().files).toEqual({ for: 'wifi', kind: 'waiting', progress: 0 });
    expect(fake.downloads()).toBe(0);
    fake.moveTo(WIFI);
    expect(store.getState().files.kind).toBe('downloading');
    // Back on mobile data mid-download: it stops and waits again, a wait, not a failure.
    fake.progress(0.3);
    fake.moveTo(MOBILE);
    await fake.finish(false);
    expect(store.getState().files).toEqual({ for: 'wifi', kind: 'waiting', progress: 0.3 });
    vi.advanceTimersByTime(MOBILE_OFFER_MS);
    void store.allowMobileData();
    await tick();
    expect(fake.choice()).toEqual({ download: 'any', on: true });
    expect(store.getState().files.kind).toBe('downloading');
  });

  it('leaves mobile data alone at the second tap of a double tap on Download', async () => {
    vi.useFakeTimers();
    const fake = fakePort({ path: MOBILE });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.download('wifi');
    // "Use Mobile Data" is where Download was now.
    expect(store.getState().files.kind).toBe('waiting');
    await vi.advanceTimersByTimeAsync(499);
    void store.allowMobileData();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.choice()).toEqual({ download: 'wifi', on: true });
    expect(fake.downloads()).toBe(0);
    // A tap made for it counts.
    await vi.advanceTimersByTimeAsync(1);
    void store.allowMobileData();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.choice()).toEqual({ download: 'any', on: true });
    expect(fake.downloads()).toBe(1);
  });

  it('counts the half second from when mobile data is offered, not from an earlier wait', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const fake = fakePort({ path: { constrained: false, expensive: false, satisfied: false } });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.download('wifi');
    expect(store.getState().files).toMatchObject({ for: 'network', kind: 'waiting' });
    vi.advanceTimersByTime(MOBILE_OFFER_MS);
    fake.moveTo(MOBILE);
    expect(store.getState().files).toMatchObject({ for: 'wifi', kind: 'waiting' });
    void store.allowMobileData();
    await tick();
    expect(fake.choice()).toEqual({ download: 'wifi', on: true });
    expect(fake.downloads()).toBe(0);
  });

  it('gives mobile data its half second each time it is offered', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const fake = fakePort({ path: MOBILE });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.download('wifi');
    expect(store.getState().files).toMatchObject({ for: 'wifi', kind: 'waiting' });
    // On Wi-Fi it goes on and fails; back on mobile data, Try Again is tapped twice.
    fake.moveTo(WIFI);
    await fake.finish(false);
    expect(store.getState().files.kind).toBe('failed');
    vi.advanceTimersByTime(MOBILE_OFFER_MS);
    fake.moveTo(MOBILE);
    await store.retry();
    expect(store.getState().files).toMatchObject({ for: 'wifi', kind: 'waiting' });
    vi.advanceTimersByTime(200);
    void store.allowMobileData();
    await tick();
    expect(fake.choice()).toEqual({ download: 'wifi', on: true });
  });

  it('picks up a download asked for at the last launch, and fetches again what a purge took', async () => {
    const fake = fakePort({ choice: { download: 'any', on: true } });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    expect(store.getState().files.kind).toBe('downloading');
    // Switched off before: nothing is fetched, though it was asked for.
    const off = fakePort({ choice: { download: 'any', on: false } });
    const quiet = createParakeetStore({ port: off.port, supported: true });
    await quiet.boot();
    expect(quiet.getState()).toEqual({ files: { kind: 'absent' }, on: false });
    expect(off.downloads()).toBe(0);
  });

  it('says a download failed, and goes on after one the background cut', async () => {
    const fake = fakePort();
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    void store.download('any');
    await tick();
    await fake.finish(false);
    expect(store.getState().files).toEqual({
      kind: 'failed',
      message: 'The network connection was lost.',
    });
    void store.retry();
    await tick();
    fake.background();
    await fake.finish(false);
    expect(store.getState().files.kind).toBe('downloading');
    fake.foreground();
    store.resume();
    await tick();
    expect(fake.downloads()).toBe(3);
  });

  it('tells which names are people’s, and none while it reads without Parakeet', async () => {
    const fake = fakePort({ here: true });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.vocabulary(['Anna Lee', 'Kaffemik'], ['Anna Lee']);
    expect(fake.people.at(-1)).toEqual(['Anna Lee']);
    await store.setOn(false);
    expect(fake.people.at(-1)).toEqual([]);
    await store.setOn(true);
    expect(fake.people.at(-1)).toEqual(['Anna Lee']);
    // A phrase that names no people (an older caller) hands none on.
    await store.vocabulary(['Kaffemik']);
    expect(fake.people.at(-1)).toEqual([]);
  });

  it('switched off, reads without Parakeet and stops a download; deleting keeps the switch', async () => {
    const fake = fakePort({ here: true });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.vocabulary(['Kaffemik']);
    expect(fake.uses.at(-1)).toBe('true [Kaffemik]');
    await store.setOn(false);
    expect(fake.uses.at(-1)).toBe('false []');
    expect(fake.choice()).toEqual({ on: false });
    await store.setOn(true);
    expect(fake.uses.at(-1)).toBe('true [Kaffemik]');
    await store.remove();
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true });
    expect(fake.uses.at(-1)).toBe('false []');
    // Off, deleting leaves it off: the switch is not the default again.
    const off = fakePort({ choice: { on: false }, here: true });
    const quiet = createParakeetStore({ port: off.port, supported: true });
    await quiet.boot();
    await quiet.remove();
    expect(quiet.getState()).toEqual({ files: { kind: 'absent' }, on: false });
    expect(off.choice()).toEqual({ on: false });

    const asked = fakePort();
    const running = createParakeetStore({ port: asked.port, supported: true });
    await running.boot();
    void running.download('any');
    await tick();
    await running.setOn(false);
    await asked.finish(false);
    expect(running.getState()).toEqual({ files: { kind: 'absent' }, on: false });
  });

  it('waits for Wi-Fi, with mobile data on offer, once a phone without a connection gets one', async () => {
    const fake = fakePort({ path: { constrained: false, expensive: false, satisfied: false } });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.download('wifi');
    expect(store.getState().files).toEqual({ for: 'network', kind: 'waiting', progress: 0 });
    fake.moveTo(MOBILE);
    expect(store.getState().files).toEqual({ for: 'wifi', kind: 'waiting', progress: 0 });
    expect(fake.downloads()).toBe(0);
  });

  it('prepares the models right after a download, so the first phrase finds them', async () => {
    const fake = fakePort();
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    const asked = store.download('any');
    await tick();
    await fake.finish(true);
    await asked;
    expect(fake.prepared()).toBe(1);
  });

  it('loads the models as a phrase starts, never at launch, and only while it reads with them', async () => {
    const fake = fakePort({ here: true });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    expect(fake.prepared()).toBe(0);
    await store.vocabulary(['Kaffemik']);
    expect(fake.prepared()).toBe(1);
    await store.setOn(false);
    await store.vocabulary(['Kaffemik']);
    expect(fake.prepared()).toBe(1);
  });

  it('starts again at once when the network comes back before the cancel lands', async () => {
    const fake = fakePort({ path: WIFI });
    // The cancel takes the download under way at once; its rejection lands later.
    const slowCancel = { ...fake.port, cancel: fake.cancelLate };
    const store = createParakeetStore({ port: slowCancel, supported: true });
    await store.boot();
    void store.download('wifi');
    await tick();
    fake.moveTo(MOBILE);
    expect(store.getState().files.kind).toBe('waiting');
    fake.moveTo(WIFI);
    expect(store.getState().files.kind).toBe('downloading');
    await new Promise((resolve) => setTimeout(resolve, 10));
    // The first download's late end is neither the answer nor a failure: the second runs on.
    expect(store.getState().files.kind).toBe('downloading');
    expect(fake.downloads()).toBe(2);
  });

  it('waits for Wi-Fi when the platform stopped the download before its path event arrived', async () => {
    const fake = fakePort();
    const stopped = {
      ...fake.port,
      download: async (_onProgress: (fraction: number) => void, wifiOnly: boolean) => {
        expect(wifiOnly).toBe(true);
        throw ParakeetNeedsWifi.make({});
      },
    };
    const store = createParakeetStore({ port: stopped, supported: true });
    await store.boot();
    await store.download('wifi');
    await tick();
    expect(store.getState().files).toEqual({ for: 'wifi', kind: 'waiting', progress: 0 });
  });

  it('offers Cohere, and Parakeet where it alone knows the language listened in', async () => {
    for (const [language, offered] of [
      [undefined, 'cohere'],
      ['en-US', 'cohere'],
      ['ja-JP', 'cohere'],
      // Neither knows Turkish.
      ['tr-TR', 'cohere'],
      ['sv-SE', 'parakeet'],
      ['uk', 'parakeet'],
    ] as const) {
      const fake = choosingPort(language === undefined ? {} : { language });
      const store = createParakeetStore({ port: fake.port, supported: true });
      // Before the launch has read what is kept, too.
      expect(store.getState().recogniser, language).toBe(offered);
      await store.boot();
      expect(store.getState(), language).toEqual({
        files: { kind: 'absent' },
        on: true,
        recogniser: offered,
      });
      expect(fake.told.at(-1), language).toBe(offered);
      // Offered, not chosen: nothing is kept.
      expect(fake.choice(), language).toBeUndefined();
    }
  });

  it('follows the language listened in at each launch until a download or a pick chose', async () => {
    const launch = async (fake: ReturnType<typeof choosingPort>) => {
      const store = createParakeetStore({ port: fake.port, supported: true });
      await store.boot();
      return store;
    };
    // Nobody chose: the next launch, in English, offers Cohere.
    const untouched = choosingPort({ language: 'sv-SE' });
    await (await launch(untouched)).setOn(false);
    expect(untouched.choice()).toEqual({ on: false });
    untouched.speaks('en-US');
    expect((await launch(untouched)).getState().recogniser).toBe('cohere');

    // Downloaded: Parakeet stays.
    const downloaded = choosingPort({ language: 'sv-SE' });
    const first = await launch(downloaded);
    const asked = first.download('wifi');
    await tick();
    await downloaded.finish(true);
    await asked;
    expect(downloaded.choice()).toEqual({ download: 'wifi', on: true, recogniser: 'parakeet' });
    downloaded.speaks('en-US');
    expect((await launch(downloaded)).getState()).toEqual(PARAKEET_HERE);

    // Picked as it was offered: it stays too.
    const picked = choosingPort({ language: 'sv-SE' });
    await (await launch(picked)).setRecogniser('parakeet');
    expect(picked.choice()).toEqual({ on: true, recogniser: 'parakeet' });
    picked.speaks('en-US');
    expect((await launch(picked)).getState().recogniser).toBe('parakeet');
  });

  it('leaves a language that changes before the launch to the launch', async () => {
    // The app was started out of view: the launch waits for it to come in
    // front, and what Automatic comes to is known before that. Parakeet's
    // files are here, Cohere was picked and never downloaded.
    const fake = choosingPort({
      choice: { on: true, recogniser: 'cohere' },
      here: ['parakeet'],
      language: 'en-US',
    });
    const store = createParakeetStore({ port: fake.port, supported: true });
    fake.speaks('de-DE');
    await store.offerAgain();
    // Nothing was looked at or told: the choice kept is not read yet.
    expect(fake.told).toEqual([]);
    expect(store.getState().files).toEqual({ kind: 'absent' });

    await store.boot();
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true, recogniser: 'cohere' });
    // The download offered is Cohere's, and it starts.
    const asked = store.download('wifi');
    await tick();
    await fake.finish(true);
    await asked;
    expect(store.getState().files.kind).toBe('ready');
    expect(fake.has('cohere')).toBe(true);
  });

  it('offers the other model at once when the language listened in changes, until someone chose', async () => {
    const launch = async (fake: ReturnType<typeof choosingPort>) => {
      const store = createParakeetStore({ port: fake.port, supported: true });
      await store.boot();
      return store;
    };
    // Nobody chose: Swedish picked in Settings offers Parakeet, Japanese Cohere again.
    const fake = choosingPort({ language: 'en-US' });
    const store = await launch(fake);
    expect(store.getState().recogniser).toBe('cohere');
    fake.speaks('sv-SE');
    await store.offerAgain();
    expect(store.getState()).toEqual({
      files: { kind: 'absent' },
      on: true,
      recogniser: 'parakeet',
    });
    expect(fake.told.at(-1)).toBe('parakeet');
    // Offered, not chosen: nothing is kept.
    expect(fake.choice()).toBeUndefined();
    fake.speaks('ja-JP');
    await store.offerAgain();
    expect(store.getState().recogniser).toBe('cohere');
    expect(fake.told.at(-1)).toBe('cohere');
    // Cohere before and after: the platform is on it again after the look
    // at Parakeet's files, so a download fetches the one shown.
    fake.speaks('en-US');
    await store.offerAgain();
    expect(store.getState().recogniser).toBe('cohere');
    expect(fake.told.at(-1)).toBe('cohere');

    // Downloaded: Cohere stays, and reads on.
    const asked = store.download('wifi');
    await tick();
    await fake.finish(true);
    await asked;
    fake.speaks('sv-SE');
    await store.offerAgain();
    expect(store.getState()).toEqual({
      files: { bytes: 609_000_000, kind: 'ready' },
      on: true,
      recogniser: 'cohere',
    });
    expect(fake.told.at(-1)).toBe('cohere');

    // Picked as it was offered: it stays too.
    const picked = choosingPort({ language: 'en-US' });
    const chosen = await launch(picked);
    await chosen.setRecogniser('cohere');
    picked.speaks('sv-SE');
    await chosen.offerAgain();
    expect(chosen.getState().recogniser).toBe('cohere');
    expect(picked.told.at(-1)).toBe('cohere');

    // Parakeet's files from before there were two: no language offers Cohere.
    const before = choosingPort({ here: ['parakeet'], language: 'en-US' });
    const kept = await launch(before);
    before.speaks('ja-JP');
    await kept.offerAgain();
    expect(kept.getState()).toEqual(PARAKEET_HERE);
    expect(before.told.at(-1)).toBe('parakeet');
    // Nor a look at them that fails just then (the Mac's helper starting again).
    let down = false;
    const flaky = choosingPort({ here: ['parakeet'], language: 'en-US' });
    const shaky = createParakeetStore({
      port: {
        ...flaky.port,
        files: () =>
          down ? Promise.reject(new Error('The helper is not running.')) : flaky.port.files(),
      },
      supported: true,
    });
    await shaky.boot();
    down = true;
    flaky.speaks('ja-JP');
    await shaky.offerAgain();
    expect(shaky.getState()).toEqual(PARAKEET_HERE);

    // A build with Parakeet alone has nothing to offer.
    const alone = fakePort({});
    const single = createParakeetStore({ port: alone.port, supported: true });
    await single.boot();
    await single.offerAgain();
    expect(single.getState().recogniser).toBeUndefined();
  });

  it('keeps reading with Parakeet’s files from before there were two', async () => {
    // Downloaded, then switched off: nothing kept says which recogniser.
    for (const choice of [undefined, { on: false }, { on: true }]) {
      const fake = choosingPort({
        ...(choice === undefined ? {} : { choice }),
        here: ['parakeet'],
        language: 'en-US',
      });
      const store = createParakeetStore({ port: fake.port, supported: true });
      await store.boot();
      expect(store.getState()).toEqual({ ...PARAKEET_HERE, on: choice?.on ?? true });
      expect(fake.told.at(-1)).toBe('parakeet');
    }
    // Its download was asked for, and iOS purged the files: fetched again, not Cohere's.
    const purged = choosingPort({ choice: { download: 'wifi', on: true }, language: 'en-US' });
    const store = createParakeetStore({ port: purged.port, supported: true });
    await store.boot();
    expect(store.getState().recogniser).toBe('parakeet');
    expect(purged.downloads()).toBe(1);
    await purged.finish(true);
    await settle();
    expect(purged.has('parakeet')).toBe(true);
    expect(purged.has('cohere')).toBe(false);
  });

  it('offers Cohere’s download when it is chosen, and keeps Parakeet’s files for the way back', async () => {
    // Kept from before there were two: the download asked for was Parakeet's.
    const fake = choosingPort({ choice: { download: 'wifi', on: true }, here: ['parakeet'] });
    const store = createParakeetStore({ port: fake.port, supported: true });
    expect(store.canChoose).toBe(true);
    await store.boot();
    expect(fake.told).toEqual(['parakeet']);
    expect(store.getState()).toEqual(PARAKEET_HERE);

    await store.setRecogniser('cohere');
    // Its files are not here, and nobody asked for them yet: offered, not started.
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true, recogniser: 'cohere' });
    expect(fake.choice()).toEqual({ on: true, recogniser: 'cohere' });
    expect(fake.downloads()).toBe(0);
    expect(fake.uses.at(-1)).toBe('false []');

    const asked = store.download('wifi');
    await tick();
    await fake.finish(true);
    await asked;
    expect(store.getState().files.kind).toBe('ready');
    expect(fake.choice()).toEqual({ download: 'wifi', on: true, recogniser: 'cohere' });
    expect(fake.uses.at(-1)).toBe('true []');

    // Back to Parakeet: its files never left.
    await store.setRecogniser('parakeet');
    expect(store.getState()).toEqual(PARAKEET_HERE);
    expect(fake.choice()).toEqual({ download: 'wifi', on: true, recogniser: 'parakeet' });
    expect(fake.told).toEqual(['parakeet', 'cohere', 'parakeet']);
  });

  it('fetches the files again after a purge, also after a look at the other recogniser', async () => {
    const fake = choosingPort({ choice: { download: 'any', on: true }, here: ['parakeet'] });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.setRecogniser('cohere');
    // Nobody asked for Cohere's files: nothing to fetch again.
    expect(fake.choice()).toEqual({ on: true, recogniser: 'cohere' });
    await store.setRecogniser('parakeet');
    // Parakeet's are here, so they stay asked for. Mobile data was allowed
    // for one download, not for the ones after a flip.
    expect(fake.choice()).toEqual({ download: 'wifi', on: true, recogniser: 'parakeet' });

    fake.purge();
    const next = createParakeetStore({ port: fake.port, supported: true });
    await next.boot();
    expect(next.getState().files.kind).toBe('downloading');
    expect(fake.downloads()).toBe(1);
  });

  it('starts no download on its own at a launch after Off, a purge and On', async () => {
    const fake = choosingPort({ choice: { download: 'any', on: true }, here: ['parakeet'] });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    await store.setOn(false);
    expect(fake.choice()).toEqual({ on: false, recogniser: 'parakeet' });
    // The other recogniser's files are here too: off, they are not asked for either.
    await store.setRecogniser('cohere');
    await store.setRecogniser('parakeet');
    expect(fake.choice()).toEqual({ on: false, recogniser: 'parakeet' });

    fake.purge();
    const second = createParakeetStore({ port: fake.port, supported: true });
    await second.boot();
    await second.setOn(true);
    // Download is offered, and was not pressed.
    const offered = { files: { kind: 'absent' }, on: true, recogniser: 'parakeet' };
    expect(second.getState()).toEqual(offered);
    const third = createParakeetStore({ port: fake.port, supported: true });
    await third.boot();
    expect(third.getState()).toEqual(offered);
    expect(fake.downloads()).toBe(0);
  });

  it('does not fetch Parakeet for a download asked of Cohere, on a build that cannot choose', async () => {
    const fake = fakePort({ choice: { download: 'any', on: true, recogniser: 'cohere' } });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true });
    expect(fake.downloads()).toBe(0);
  });

  it('starts no download when the network comes back while the recogniser changes', async () => {
    // Parakeet's download waits for Wi-Fi.
    const fake = choosingPort({ choice: { download: 'wifi', on: true }, path: MOBILE });
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    expect(store.getState().files).toEqual({ for: 'wifi', kind: 'waiting', progress: 0 });
    // The platform reads with Cohere already, and the store has not settled yet.
    held.hold('recogniser');
    void store.setRecogniser('cohere');
    await settle();
    fake.moveTo(WIFI);
    await settle();
    held.hold(undefined);
    held.release();
    await settle();
    // Nobody asked for Cohere's files: Parakeet's request does not fetch them.
    expect(fake.downloads()).toBe(0);
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true, recogniser: 'cohere' });
    // Nor does Wi-Fi coming back later.
    fake.moveTo(MOBILE);
    fake.moveTo(WIFI);
    await settle();
    expect(fake.downloads()).toBe(0);
  });

  it('allows no mobile data for a model nobody asked to download', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    // Parakeet's download waits for Wi-Fi: the screen offers Use Mobile Data.
    const fake = choosingPort({ choice: { download: 'wifi', on: true }, path: MOBILE });
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    expect(store.getState().files).toEqual({ for: 'wifi', kind: 'waiting', progress: 0 });
    vi.advanceTimersByTime(MOBILE_OFFER_MS);
    // Cohere is picked, and the button is pressed before the screen has caught up.
    held.hold('recogniser');
    void store.setRecogniser('cohere');
    void store.allowMobileData();
    await settle();
    held.hold(undefined);
    held.release();
    await settle();
    // The press was for Parakeet's download, which is no longer asked for.
    expect(fake.downloads()).toBe(0);
    expect(fake.choice()).toEqual({ on: true, recogniser: 'cohere' });
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true, recogniser: 'cohere' });
  });

  it('goes on with the download when the network came back during a change that failed', async () => {
    const fake = choosingPort({ choice: { download: 'wifi', on: true }, path: MOBILE });
    const held = holding(fake.port);
    // The platform refuses Cohere, after a while.
    const port: ParakeetPort = {
      ...held.port,
      recogniser: async (name) => {
        await held.port.recogniser?.(name);
        if (name === 'cohere') {
          throw new Error('refused');
        }
      },
    };
    const store = createParakeetStore({ port, supported: true });
    await store.boot();
    held.hold('recogniser');
    void store.setRecogniser('cohere');
    await settle();
    fake.moveTo(WIFI);
    await settle();
    expect(fake.downloads()).toBe(0);
    held.hold(undefined);
    held.release();
    await settle();
    // Parakeet still reads, and its download was asked for: it runs now.
    expect(fake.downloads()).toBe(1);
    expect(store.getState()).toEqual({
      files: { kind: 'downloading', progress: 0 },
      on: true,
      recogniser: 'parakeet',
    });
  });

  it('forgets the download with the switch off while the files are not here', async () => {
    const fake = choosingPort({});
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    void store.download('wifi');
    await settle();
    await store.setOn(false);
    // The recogniser downloaded stays the one chosen.
    expect(fake.choice()).toEqual({ on: false, recogniser: 'cohere' });
    await store.setOn(true);
    const next = createParakeetStore({ port: fake.port, supported: true });
    await next.boot();
    expect(next.getState().files.kind).toBe('absent');
    expect(fake.downloads()).toBe(1);
  });

  it('says the files are here when the switch goes off as their download lands', async () => {
    const fake = choosingPort({});
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    void store.download('wifi');
    await settle();
    // The download ends, and the look at its files is still out.
    held.hold('files');
    fake.land(true);
    await settle();
    void store.setOn(false);
    await settle();
    held.hold(undefined);
    held.release();
    await settle();
    expect(store.getState()).toEqual({
      files: { bytes: 609_000_000, kind: 'ready' },
      on: false,
      recogniser: 'cohere',
    });
    expect(fake.uses.at(-1)).toBe('false []');
    // Off forgot the download asked for, as it does when the files were here before.
    expect(fake.choice()).toEqual({ on: false, recogniser: 'cohere' });
  });

  it('reads with Cohere again after a launch, through the switch and a delete', async () => {
    const fake = choosingPort({ choice: { on: true, recogniser: 'cohere' }, here: ['cohere'] });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    expect(fake.told).toEqual(['cohere']);
    expect(store.getState().recogniser).toBe('cohere');
    expect(store.getState().files.kind).toBe('ready');
    await store.setOn(false);
    expect(fake.choice()).toEqual({ on: false, recogniser: 'cohere' });
    await store.setOn(true);
    await store.remove();
    expect(fake.choice()).toEqual({ on: true, recogniser: 'cohere' });
    expect(store.getState()).toEqual({ files: { kind: 'absent' }, on: true, recogniser: 'cohere' });
  });

  it('stops the other recogniser’s download when the choice changes', async () => {
    const fake = choosingPort({});
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    void store.download('wifi');
    await tick();
    expect(store.getState().files.kind).toBe('downloading');
    await store.setRecogniser('parakeet');
    expect(store.getState()).toEqual({
      files: { kind: 'absent' },
      on: true,
      recogniser: 'parakeet',
    });
    // Its late end changes nothing.
    await tick();
    expect(store.getState().files).toEqual({ kind: 'absent' });
  });

  it('ends on the recogniser chosen last when the switch is flipped twice at once', async () => {
    const fake = choosingPort({ here: ['parakeet'] });
    const store = createParakeetStore({ port: fake.port, supported: true });
    await store.boot();
    // The second flip lands while the first is still telling the platform.
    void store.setRecogniser('cohere');
    await store.setRecogniser('parakeet');
    expect(store.getState()).toEqual(PARAKEET_HERE);
    expect(fake.told.slice(-2)).toEqual(['cohere', 'parakeet']);
    // And the first flip that lands before the start has read what was kept.
    const early = choosingPort({ choice: { on: true }, here: ['parakeet'] });
    const late = createParakeetStore({ port: early.port, supported: true });
    void late.boot();
    await late.setRecogniser('cohere');
    expect(late.getState()).toEqual({ files: { kind: 'absent' }, on: true, recogniser: 'cohere' });
  });

  it('keeps the choice, the files and the reading in step through every short order of steps', async () => {
    // Each order twice: every step awaited, and all of them at once.
    // From Parakeet's files of before there were two, and from nothing: Cohere is offered.
    const starts = [
      { first: 'parakeet', here: ['parakeet'] },
      { first: 'cohere', here: [] },
    ] as const;
    for (const order of orders(4)) {
      for (const [atOnce, start] of [false, true].flatMap((each) =>
        starts.map((from) => [each, from] as const),
      )) {
        const fake = choosingPort({ here: start.here });
        const store = createParakeetStore({ port: fake.port, supported: true });
        await store.boot();
        const act = (step: Step): unknown => {
          switch (step) {
            case 'cohere':
            case 'parakeet':
              return store.setRecogniser(step);
            case 'download':
              // As the screens offer it: only while the files are not here.
              return store.getState().files.kind === 'absent' ? store.download('wifi') : undefined;
            case 'arrive':
              return fake.land(true);
            case 'off':
              return store.setOn(false);
            case 'on':
              return store.setOn(true);
            case 'delete':
              return store.remove();
            case 'swedish':
              // Settings › Dictation › Language: a language Parakeet alone knows.
              fake.speaks('sv-SE');
              return store.offerAgain();
          }
        };
        for (const step of order) {
          act(step);
          if (!atOnce) {
            await settle();
          }
        }
        await settle();
        // A download still under way arrives, so nothing is left in flight.
        fake.land(true);
        await settle();

        const told = `${start.first}: ${order.join(' ')}${atOnce ? ' (at once)' : ''}`;
        const state = store.getState();
        const reads = state.recogniser;
        const chosen = order.findLast((step) => step === 'cohere' || step === 'parakeet');
        // The recogniser is the one chosen last, or the one offered (which
        // the language may have moved to Parakeet, until a download chose);
        // what is kept names no other, and names it once it was chosen.
        if (chosen !== undefined || !order.includes('swedish')) {
          expect(reads, told).toBe(chosen ?? start.first);
        }
        expect(fake.choice()?.recogniser ?? reads, told).toBe(reads);
        if (chosen !== undefined) {
          expect(fake.choice()?.recogniser, told).toBe(chosen);
        }
        // A download asked for is of a recogniser chosen with it.
        if (fake.choice()?.download !== undefined) {
          expect(fake.choice()?.recogniser, told).toBe(reads);
        }
        expect(fake.told.at(-1), told).toBe(reads);
        // "On this iPhone" is said of its files only, and it reads with them only then.
        const here = reads !== undefined && fake.has(reads);
        expect(state.files.kind === 'ready', told).toBe(here);
        expect(fake.uses.at(-1)?.startsWith('true'), told).toBe(state.on && here);
      }
    }
  });

  it('does not call a finished download the other recogniser’s when the switch is flipped as it ends', async () => {
    const fake = choosingPort({});
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    void store.download('wifi');
    await settle();
    // Cohere's download ends, and its files are still being looked at as Parakeet is chosen.
    held.hold('files');
    fake.land(true);
    await settle();
    held.hold(undefined);
    await store.setRecogniser('parakeet');
    held.release();
    await settle();
    expect(store.getState()).toEqual({
      files: { kind: 'absent' },
      on: true,
      recogniser: 'parakeet',
    });
    expect(fake.uses.at(-1)).toBe('false []');
  });

  it('keeps a download on Wi-Fi, and stops it, when the switch goes off as it is asked for', async () => {
    const fake = choosingPort({});
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    held.hold('writeChoice');
    void store.download('wifi');
    void store.setOn(false);
    await settle();
    held.hold(undefined);
    held.release();
    await settle();
    expect(held.wifiOnly).toEqual([true]);
    const off = { files: { kind: 'absent' }, on: false, recogniser: 'cohere' };
    expect(store.getState()).toEqual(off);
    // Nothing goes on behind the screen: the download was stopped.
    fake.land(true);
    await settle();
    expect(store.getState()).toEqual(off);
    expect(fake.has('cohere')).toBe(false);
  });

  it('reads with files already here when Download was pressed before the flip to them landed', async () => {
    const fake = choosingPort({ choice: { on: true, recogniser: 'parakeet' }, here: ['cohere'] });
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    expect(store.getState().files.kind).toBe('absent');
    await store.setOn(false);
    // Cohere is chosen, and Download pressed while the screen still offers Parakeet's.
    held.hold('recogniser');
    void store.setRecogniser('cohere');
    void store.download('wifi');
    await settle();
    held.hold(undefined);
    held.release();
    await settle();
    expect(store.getState()).toEqual({
      files: { bytes: 609_000_000, kind: 'ready' },
      on: true,
      recogniser: 'cohere',
    });
    expect(fake.downloads()).toBe(0);
    expect(fake.uses.at(-1)).toBe('true []');
  });

  it('does not fetch the files again when Try Again waited behind the download that brought them', async () => {
    const fake = choosingPort({});
    const held = holding(fake.port);
    const store = createParakeetStore({ port: held.port, supported: true });
    await store.boot();
    // Download tapped twice: the second waits to be written while the first fails.
    held.hold('writeChoice');
    void store.download('wifi');
    void store.download('wifi');
    await settle();
    held.release();
    await settle();
    fake.land(false);
    await settle();
    expect(store.getState().files.kind).toBe('failed');
    // The switch and Try Again wait behind it; its download arrives meanwhile.
    void store.setOn(true);
    void store.retry();
    held.release();
    await settle();
    fake.land(true);
    await settle();
    held.hold(undefined);
    held.release();
    await settle();
    expect(store.getState()).toEqual({
      files: { bytes: 609_000_000, kind: 'ready' },
      on: true,
      recogniser: 'cohere',
    });
    expect(fake.downloads()).toBe(2);
  });

  it('reads with Parakeet where the build cannot choose, whatever was kept', async () => {
    const fake = fakePort({ choice: { on: true, recogniser: 'cohere' }, here: true });
    const store = createParakeetStore({ port: fake.port, supported: true });
    expect(store.canChoose).toBe(false);
    await store.boot();
    expect(store.getState()).toEqual({ files: { bytes: 712_000_000, kind: 'ready' }, on: true });
    await store.setRecogniser('cohere');
    expect(store.getState().recogniser).toBeUndefined();
  });

  it('does nothing where the build has no Parakeet', async () => {
    const store = createParakeetStore({ reason: 'off', supported: false });
    await store.download('any');
    expect(store.getState()).toEqual({ files: { kind: 'unsupported', reason: 'off' }, on: false });
  });
});
