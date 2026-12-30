import { failureText } from '@calendar/core';
import { Effect, Schema } from 'effect';
import type { NetworkReading } from './assistantModel.ts';
import { createMobileOffer } from './mobileOffer.ts';
import {
  PARAKEET_DEFAULT,
  type ParakeetChoice,
  type ParakeetFilesState,
  type ParakeetState,
  type ParakeetUnsupported,
  type PhraseRecogniser,
  readsWithParakeet,
  recogniserFor,
  speechModelBytes,
} from './parakeetModel.ts';

/**
 * The speech model on a device, for both apps: the switch (Settings ›
 * Dictation › Read With Cohere or Parakeet, on from the start), which of
 * the two reads, the download the person asked for, and whether dictation
 * reads with it. The platform does the work
 * through `ParakeetPort` (iOS: maytide-speech; Mac: the helper over
 * Electron main); this decides when. Plain TypeScript over a port, as the
 * Assistant's download stores are.
 */
export interface ParakeetPort {
  /** Whether the app is in front: a download that fails behind it goes on once it is back. */
  readonly active?: () => boolean;
  readonly cancel: () => void;
  /**
   * Fetches what is missing of both models; rejects after `cancel`, and
   * with `ParakeetNeedsWifi` when `wifiOnly` and the network turned to
   * mobile data or Low Data Mode (the platform stops it at once).
   */
  readonly download: (onProgress: (fraction: number) => void, wifiOnly: boolean) => Promise<void>;
  readonly files: () => Promise<{ readonly bytes: number; readonly here: boolean }>;
  /**
   * The language dictation listens in ("sv-SE": the one picked in
   * Settings › Dictation, else what Automatic is there), as the platform's
   * recogniser is told it, for the recogniser offered until someone chose
   * one; without it, Cohere.
   */
  readonly language?: () => string | undefined;
  /** The iPhone's network: without it the download never waits for Wi-Fi (the Mac). */
  readonly network?: {
    readonly path: () => NetworkReading;
    readonly subscribe: (listener: (path: NetworkReading) => void) => () => void;
  };
  /** Loads the models in the background (as a phrase starts); nothing where they are loaded. */
  readonly prepare?: () => Promise<void>;
  readonly readChoice: () => Promise<ParakeetChoice | undefined>;
  /**
   * Which recogniser reads, and whose files `files`, `download` and
   * `prepare` mean from then on. Absent where the build has Parakeet alone
   * (an iPhone build from before Cohere).
   */
  readonly recogniser?: (name: PhraseRecogniser) => Promise<void>;
  readonly remove: () => Promise<void>;
  /**
   * Dictation reads with Parakeet, with these names, or no longer does;
   * `people` says which of them are people's (a closer match, #385).
   */
  readonly use: (
    on: boolean,
    vocabulary: ReadonlyArray<string>,
    people: ReadonlyArray<string>,
  ) => Promise<void>;
  readonly writeChoice: (choice: ParakeetChoice) => Promise<void>;
}

export type ParakeetStoreDeps =
  | { readonly reason: ParakeetUnsupported; readonly supported: false }
  | { readonly port: ParakeetPort; readonly supported: true };

export interface ParakeetStore {
  /** Over mobile data too, after the person said so (iPhone); nothing just after it came to be offered (`createMobileOffer`). */
  readonly allowMobileData: () => Promise<void>;
  /** At app start: the choice kept, the files found, a download asked for picked up. */
  readonly boot: () => Promise<void>;
  /** Whether this build can read with another recogniser (`setRecogniser`). */
  readonly canChoose: boolean;
  /**
   * Fetches the recogniser that reads (and switches it on): over Wi-Fi only
   * (`wifi`), or any network. It is the one chosen from then on.
   */
  readonly download: (network: 'any' | 'wifi') => Promise<void>;
  readonly getState: () => ParakeetState;
  /** The network now, for the offer's wording. */
  readonly network: () => NetworkReading | undefined;
  /**
   * The language dictation listens in changed (Settings › Dictation ›
   * Language): the recogniser offered follows it. Nothing once someone
   * chose one, with a pick or a download.
   */
  readonly offerAgain: () => Promise<void>;
  /**
   * Deletes the files, the other recogniser's too; the switch stays as it
   * was, and the download is offered again.
   */
  readonly remove: () => Promise<void>;
  /** The app is in front again: a download the background cut goes on. */
  readonly resume: () => void;
  readonly retry: () => Promise<void>;
  /** The switch; off also stops a download under way. */
  readonly setOn: (on: boolean) => Promise<void>;
  /**
   * The person chose the recogniser that reads. A download under way
   * stops, and the new one's is offered, not started: it was not asked
   * for. Files already here are used at once; the other's stay.
   */
  readonly setRecogniser: (name: PhraseRecogniser) => Promise<void>;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * As a phrase starts: the names dictation listens for, handed on when it
   * reads with Parakeet, and its models loaded meanwhile; `people` are the
   * terms that are people's names.
   */
  readonly vocabulary: (
    terms: ReadonlyArray<string>,
    people?: ReadonlyArray<string>,
  ) => Promise<void>;
}

/** What every action does where the build has no Parakeet. */
const nothing = async (): Promise<void> => undefined;

/** The platform stopped a Wi-Fi-only download: the network turned to mobile data or Low Data Mode. */
export class ParakeetNeedsWifi extends Schema.TaggedError<
  ParakeetNeedsWifi,
  { readonly brand: unique symbol }
>()('ParakeetNeedsWifi', {
  message: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed('Parakeet downloads on Wi-Fi only.')),
  ),
}) {}

const needsWifi = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { readonly name?: unknown }).name === 'ParakeetNeedsWifi';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : failureText(error);

/** The recogniser as a choice and a state carry it: nothing where there is none. */
const reading = (name: PhraseRecogniser | undefined) =>
  name === undefined ? {} : { recogniser: name };

/** What a look at the files says when it fails. */
const NOT_HERE = { bytes: 0, here: false };

/** The files as the screens show them once they are here. */
const ready = (found: { bytes: number; here: boolean }): ParakeetFilesState | undefined =>
  found.here ? { bytes: found.bytes, kind: 'ready' } : undefined;

/** Where a download stands: its last progress, kept while it waits. */
const progressOf = (files: ParakeetFilesState): number =>
  files.kind === 'downloading' || files.kind === 'waiting' ? files.progress : 0;

/**
 * The speech model of the e2e runs and the screenshots, for both apps:
 * kept in memory, a download that is done at once, nothing loaded. Each
 * recogniser has its own files, as on a device. `language`: the one
 * picked in Settings › Dictation, never the machine's own, so Cohere is
 * the one offered on any machine until a run picks another.
 */
export const fixtureParakeetPort = (language?: () => string | undefined): ParakeetPort => {
  const here = new Set<PhraseRecogniser>();
  let reads: PhraseRecogniser = 'parakeet';
  let choice: ParakeetChoice | undefined;
  return {
    cancel: () => undefined,
    download: async (onProgress) => {
      onProgress(1);
      here.add(reads);
    },
    files: async () => ({
      bytes: here.has(reads) ? speechModelBytes(reads) : 0,
      here: here.has(reads),
    }),
    ...(language === undefined ? {} : { language }),
    readChoice: async () => choice,
    recogniser: async (name) => {
      reads = name;
    },
    remove: async () => {
      here.clear();
    },
    use: async () => undefined,
    writeChoice: async (next) => {
      choice = next;
    },
  };
};

export const createParakeetStore = (deps: ParakeetStoreDeps): ParakeetStore => {
  const listeners = new Set<() => void>();
  let state: ParakeetState = deps.supported
    ? {
        files: { kind: 'absent' },
        on: PARAKEET_DEFAULT.on,
        // Until the launch has read what is kept: the one offered.
        ...reading(
          deps.port.recogniser === undefined ? undefined : recogniserFor(deps.port.language?.()),
        ),
      }
    : { files: { kind: 'unsupported', reason: deps.reason }, on: false };
  const mobileOffer = createMobileOffer();
  const put = (next: ParakeetState) => {
    state = next;
    mobileOffer.shown(state.files.kind === 'waiting' && state.files.for === 'wifi');
    for (const listener of listeners) {
      listener();
    }
  };
  const set = (next: Partial<ParakeetState>) => put({ ...state, ...next });
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  if (!deps.supported) {
    return {
      allowMobileData: nothing,
      boot: nothing,
      canChoose: false,
      download: nothing,
      getState: () => state,
      network: () => undefined,
      offerAgain: nothing,
      remove: nothing,
      resume: () => undefined,
      retry: nothing,
      setOn: nothing,
      setRecogniser: nothing,
      subscribe,
      vocabulary: nothing,
    };
  }
  const { port } = deps;
  let choice: ParakeetChoice = PARAKEET_DEFAULT;
  /** Whether the launch has begun: until then the choice kept is unread. */
  let launched = false;
  let terms: ReadonlyArray<string> = [];
  let people: ReadonlyArray<string> = [];
  /** The download under way, so a second ask joins it. */
  let running: Promise<void> | undefined;
  /**
   * Which download counts: one stopped on purpose (the network, the switch,
   * a delete) is no longer it, so its late end is neither a failure nor a
   * success, and a new one can start before the cancel lands.
   */
  let current = 0;
  /** Cut by the background: goes on with `resume`. */
  let paused = false;
  let watching: (() => void) | undefined;
  /**
   * The recogniser is changing: the platform may read with the new one
   * already while the download asked for is still the old one's, so none
   * starts on its own until the change has settled.
   */
  let flipping = false;

  const apply = () =>
    port
      .use(
        readsWithParakeet(state),
        readsWithParakeet(state) ? terms : [],
        readsWithParakeet(state) ? people : [],
      )
      .catch(() => undefined);

  const remember = async (next: ParakeetChoice) => {
    choice = next;
    await port.writeChoice(next).catch(() => undefined);
  };

  /** Tells the platform which recogniser reads; false where it cannot, or failed to. */
  const tell = async (name: PhraseRecogniser): Promise<boolean> =>
    port.recogniser === undefined
      ? false
      : port.recogniser(name).then(
          () => true,
          () => false,
        );

  /**
   * Nobody chose yet: Parakeet where its files are here from before there
   * were two, else the one the language dictation listens in asks for.
   */
  const offered = async (): Promise<PhraseRecogniser> => {
    const name = recogniserFor(port.language?.());
    if (name === 'parakeet' || !(await tell('parakeet'))) {
      return name;
    }
    return (await port.files().catch(() => NOT_HERE)).here ? 'parakeet' : name;
  };

  /** What the network allows now: the download, or the wait it needs. */
  const blockedBy = (): 'network' | 'wifi' | undefined => {
    const path = port.network?.path();
    if (path === undefined) {
      return undefined;
    }
    if (!path.satisfied) {
      return 'network';
    }
    return choice.download === 'wifi' && (path.expensive || path.constrained) ? 'wifi' : undefined;
  };

  const settle = async (mine: number) => {
    const found = await port.files().catch(() => NOT_HERE);
    // Stopped while the files were looked at (a delete, the other recogniser).
    if (mine !== current) {
      return;
    }
    set({
      files: ready(found) ?? {
        kind: 'failed',
        message: 'Not every file of the speech model arrived.',
      },
    });
    await apply();
    // The Neural Engine prepares a new download once, for half a minute:
    // now, not while the first phrase waits.
    if (readsWithParakeet(state)) {
      await port.prepare?.().catch(() => undefined);
    }
  };

  const run = (): Promise<void> => {
    if (running !== undefined) {
      return running;
    }
    current += 1;
    const mine = current;
    paused = false;
    set({ files: { kind: 'downloading', progress: progressOf(state.files) } });
    running = port
      .download((fraction) => {
        if (mine === current && state.files.kind === 'downloading') {
          set({ files: { kind: 'downloading', progress: fraction } });
        }
      }, choice.download === 'wifi')
      .then(
        () => (mine === current ? settle(mine) : undefined),
        (error: unknown) => {
          if (mine !== current) {
            return;
          }
          // Stopped for the network (by the platform, before its path event
          // arrived here): a wait, not a failure.
          const waitFor = blockedBy() ?? (needsWifi(error) ? ('wifi' as const) : undefined);
          if (waitFor !== undefined) {
            set({ files: { for: waitFor, kind: 'waiting', progress: progressOf(state.files) } });
            return;
          }
          if (port.active !== undefined && !port.active()) {
            paused = true;
            return;
          }
          set({ files: { kind: 'failed', message: messageOf(error) } });
        },
      )
      .finally(() => {
        if (mine === current) {
          running = undefined;
        }
      });
    return running;
  };

  /** The download, now or once the network allows it. */
  const begin = (): Promise<void> => {
    watch();
    const waitFor = blockedBy();
    if (waitFor !== undefined) {
      set({ files: { for: waitFor, kind: 'waiting', progress: progressOf(state.files) } });
      return Promise.resolve();
    }
    return run();
  };

  const stop = () => {
    if (running !== undefined) {
      current += 1;
      running = undefined;
      port.cancel();
    }
  };

  /** The download asked for follows the network: it waits, or goes on. */
  const follow = () => {
    if (flipping || choice.download === undefined || state.files.kind === 'ready') {
      return;
    }
    const waitFor = blockedBy();
    if (waitFor !== undefined && state.files.kind === 'downloading') {
      stop();
      set({ files: { for: waitFor, kind: 'waiting', progress: progressOf(state.files) } });
    } else if (waitFor === undefined && state.files.kind === 'waiting') {
      void run();
    } else if (
      waitFor !== undefined &&
      state.files.kind === 'waiting' &&
      state.files.for !== waitFor
    ) {
      // Online now, on mobile data: it waits for Wi-Fi, and mobile data can be allowed.
      set({ files: { ...state.files, for: waitFor } });
    }
  };

  /** Follows the network while a download is asked for. */
  const watch = () => {
    if (watching === undefined && port.network !== undefined) {
      watching = port.network.subscribe(follow);
    }
  };

  /**
   * What the person asks for, one after the other: each change reads the
   * choice, writes it and asks the platform, and another in between would
   * start from half of it (a download over mobile data that was asked for
   * on Wi-Fi, the other recogniser's files called this one's). A download
   * it starts runs on after its turn.
   */
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <A>(work: () => Promise<A>): Promise<A> => {
    const mine = turn.then(work, work);
    turn = mine;
    return mine;
  };
  /** A turn that may start the download, which is waited for after it. */
  const starting = async (work: () => Promise<boolean>): Promise<void> => {
    const { download } = await inTurn(async () => ({
      download: (await work()) ? begin() : undefined,
    }));
    await download;
  };

  return {
    allowMobileData: async () => {
      // Asked at the press, not in its turn: by then the offer may have been up long enough.
      if (!mobileOffer.takesTap()) {
        return;
      }
      await starting(async () => {
        // Allowed for the download that waits for Wi-Fi. By its turn that
        // may be gone (the other recogniser picked, switched off): the
        // press was not for whatever is shown now.
        if (state.files.kind !== 'waiting' || state.files.for !== 'wifi') {
          return false;
        }
        await remember({ ...choice, download: 'any', ...reading(state.recogniser) });
        return true;
      });
    },
    boot: () =>
      inTurn(async () => {
        launched = true;
        const kept = (await port.readChoice().catch(() => undefined)) ?? PARAKEET_DEFAULT;
        // A download kept without a recogniser is from before there were two.
        const chosen = kept.recogniser ?? (kept.download === undefined ? undefined : 'parakeet');
        const name = chosen ?? (await offered());
        // Told at every start: the platform may still hold the last one (a
        // reload). A build that cannot choose reads with Parakeet.
        const told = await tell(name);
        // A download asked for of a recogniser this build cannot read with is not Parakeet's.
        const asked = told || name !== 'cohere' ? kept.download : undefined;
        choice = {
          ...(asked === undefined ? {} : { download: asked }),
          on: kept.on,
          ...reading(told ? chosen : undefined),
        };
        put({ files: state.files, on: choice.on, ...reading(told ? name : undefined) });
        const found = ready(await port.files().catch(() => NOT_HERE));
        if (found !== undefined) {
          set({ files: found });
        } else if (choice.download !== undefined && choice.on) {
          // Asked for and not here: an unfinished download, or a purged cache.
          void begin();
        }
        await apply();
      }),
    canChoose: port.recogniser !== undefined,
    download: (network) =>
      starting(async () => {
        // The one offered is chosen with its download: another language
        // listened in later keeps it.
        await remember({ download: network, on: true, ...reading(state.recogniser) });
        set({ on: true });
        if (state.files.kind !== 'ready') {
          return true;
        }
        // Here by now (the other recogniser's files, asked for while it was chosen): it reads.
        await apply();
        return false;
      }),
    getState: () => state,
    network: () => port.network?.path(),
    offerAgain: () =>
      inTurn(async () => {
        // Chosen, with a pick or a download, or a build with Parakeet alone:
        // no language moves it. Nor files that are here and read (Parakeet's
        // from before there were two): a look at them that failed now would
        // take them for gone. Before the launch nothing is offered yet: the
        // launch reads what is kept and asks for the language itself (an
        // app started out of view launches when it comes in front).
        if (
          !launched ||
          port.recogniser === undefined ||
          choice.recogniser !== undefined ||
          state.files.kind === 'ready'
        ) {
          return;
        }
        const name = await offered();
        // Told either way: the look at Parakeet's files left the platform on Parakeet.
        if (!(await tell(name)) || name === state.recogniser) {
          return;
        }
        const found = await port.files().catch(() => NOT_HERE);
        put({ files: ready(found) ?? { kind: 'absent' }, on: state.on, ...reading(name) });
        await apply();
      }),
    remove: () =>
      inTurn(async () => {
        stop();
        await remember({ on: choice.on, ...reading(choice.recogniser) });
        await port.remove().catch(() => undefined);
        set({ files: { kind: 'absent' } });
        await apply();
      }),
    resume: () => {
      if (!flipping && paused && choice.download !== undefined) {
        void begin();
      }
    },
    // Not once the files are here: the press may have waited behind the download that brought them.
    retry: () =>
      starting(async () => choice.download !== undefined && state.files.kind !== 'ready'),
    setOn: (on) =>
      inTurn(async () => {
        if (on) {
          await remember({ ...choice, on: true });
        } else {
          const here = state.files.kind === 'ready';
          stop();
          // Off forgets the download asked for: none starts on its own at a
          // later launch, after the switch went on again.
          await remember({ on: false, ...reading(choice.recogniser) });
          if (!here) {
            // A download that ended just now brought the files, and its own
            // look at them was dropped with the stop.
            set({ files: ready(await port.files().catch(() => NOT_HERE)) ?? { kind: 'absent' } });
          }
        }
        set({ on });
        await apply();
      }),
    setRecogniser: (name) =>
      inTurn(async () => {
        if (name === state.recogniser) {
          // The one offered, chosen now: the language listened in no longer moves it.
          if (choice.recogniser === undefined) {
            await remember({ ...choice, recogniser: name });
          }
          return;
        }
        flipping = true;
        try {
          if (!(await tell(name))) {
            return;
          }
          const found = await port.files().catch(() => NOT_HERE);
          // In one step, after the last wait: a download under way was the
          // other recogniser's.
          stop();
          paused = false;
          put({ files: ready(found) ?? { kind: 'absent' }, on: state.on, ...reading(name) });
          // Files that are here stay asked for while the switch is on, so a
          // purged cache fetches them again. Over Wi-Fi: mobile data was
          // allowed for one download, of the other recogniser.
          const kept: ParakeetChoice = { on: choice.on, ...reading(name) };
          await remember(found.here && choice.on ? { ...kept, download: 'wifi' } : kept);
          await apply();
        } finally {
          flipping = false;
          // The network may have moved meanwhile, for a change that did not happen.
          follow();
        }
      }),
    subscribe,
    vocabulary: async (next, nextPeople = []) => {
      terms = next;
      people = nextPeople;
      await apply();
      // The load runs while the phrase is said, not at launch.
      if (readsWithParakeet(state)) {
        await port.prepare?.().catch(() => undefined);
      }
    },
  };
};
