/** What removing the folders needs of `expo-file-system`. */
interface CacheFolders {
  readonly cache: string;
  readonly Directory: new (
    parent: string,
    name: string,
  ) => { readonly delete: () => void; readonly exists: boolean };
}

/**
 * Deletes what the removed Model Spike and Speech Spike pages left in the
 * caches: a model file of 834 MB or more, and recordings. Their own Delete
 * rows went with the pages, so nothing else in the app would free the room.
 */
export const removeSpikeFiles = ({ cache, Directory }: CacheFolders): void => {
  for (const name of ['model-spike', 'speech-spike']) {
    try {
      const folder = new Directory(cache, name);
      if (folder.exists) {
        folder.delete();
      }
    } catch {
      // A folder that cannot go stays; the next launch tries again.
    }
  }
};
