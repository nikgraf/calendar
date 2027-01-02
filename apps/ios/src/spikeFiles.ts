/** A file or folder in the caches, as `expo-file-system` lists it. */
interface CacheEntry {
  readonly delete: () => void;
  readonly name: string;
}

/** What the cleanup needs of `expo-file-system`. */
interface CacheFolders {
  readonly cache: string;
  readonly Directory: new (
    ...path: Array<string>
  ) => CacheEntry & { readonly exists: boolean; readonly list: () => ReadonlyArray<CacheEntry> };
}

/** The pages' folders (`model-spike`, `speech-spike`) and the reports they shared, beside them. */
const LEFT_BY_A_PAGE = /^(?:model|speech)-spike(?:-.*\.json)?$/u;

const remove = (entry: CacheEntry): void => {
  try {
    entry.delete();
  } catch {
    // What cannot go stays; the next launch tries again.
  }
};

/**
 * Deletes what the Model Spike and Speech Spike pages left in the caches of
 * a production app, which had them until #639: nothing in it reads or
 * frees those files any more. They are a model file
 * of 834 MB or more, the recordings, the reports, and the speech model
 * only Speech Spike could fetch (Parakeet v3, in FluidAudio's folder for
 * it beside dictation's own models).
 */
export const removeSpikeFiles = ({ cache, Directory }: CacheFolders): void => {
  try {
    for (const entry of new Directory(cache).list()) {
      if (LEFT_BY_A_PAGE.test(entry.name)) {
        remove(entry);
      }
    }
    const parakeetV3 = new Directory(cache, 'parakeet', 'parakeet-tdt-0.6b-v3');
    if (parakeetV3.exists) {
      remove(parakeetV3);
    }
  } catch {
    // Caches that cannot be read are looked at again at the next launch.
  }
};
