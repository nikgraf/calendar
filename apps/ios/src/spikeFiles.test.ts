import { expect, it } from 'vite-plus/test';
import { removeSpikeFiles } from './spikeFiles.ts';

/** The caches with `folders` in them; deleting `stuck` fails. */
const caches = (folders: ReadonlyArray<string>, stuck?: string) => {
  const left = new Set(folders);
  class Directory {
    constructor(
      private readonly parent: string,
      private readonly name: string,
    ) {}
    delete() {
      if (this.name === stuck) {
        throw new Error('busy');
      }
      left.delete(this.name);
    }
    get exists() {
      return this.parent === 'caches' && left.has(this.name);
    }
  }
  return { fs: { cache: 'caches', Directory }, left };
};

it('deletes what the spike pages left, and nothing beside it', () => {
  const { fs, left } = caches(['assistant-model', 'model-spike', 'parakeet', 'speech-spike']);
  removeSpikeFiles(fs);
  expect([...left]).toEqual(['assistant-model', 'parakeet']);
});

it('goes on past a folder that cannot be deleted, and past one that is not there', () => {
  const { fs, left } = caches(['model-spike', 'speech-spike'], 'model-spike');
  removeSpikeFiles(fs);
  expect([...left]).toEqual(['model-spike']);
  expect(() => removeSpikeFiles(caches([]).fs)).not.toThrow();
});
