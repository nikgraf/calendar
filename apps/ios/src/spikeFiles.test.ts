import { expect, it } from 'vite-plus/test';
import { removeSpikeFiles } from './spikeFiles.ts';

/** The caches with `paths` in them; deleting `stuck` fails. */
const caches = (paths: ReadonlyArray<string>, stuck?: string) => {
  const left = new Set(paths);
  class Directory {
    private readonly path: string;
    constructor(...path: Array<string>) {
      this.path = path.join('/');
    }
    delete() {
      if (this.path === `caches/${String(stuck)}`) {
        throw new Error('busy');
      }
      left.delete(this.path.slice('caches/'.length));
    }
    get exists() {
      return left.has(this.path.slice('caches/'.length));
    }
    list(): ReadonlyArray<Directory> {
      return [...left]
        .filter((path) => !path.includes('/'))
        .map((name) => new Directory(this.path, name));
    }
    get name() {
      return this.path.slice(this.path.lastIndexOf('/') + 1);
    }
  }
  return { fs: { cache: 'caches', Directory }, left };
};

const KEPT = [
  'assistant-model',
  'parakeet',
  'parakeet/cohere-transcribe-2.0-nano',
  'parakeet/parakeet-ctc-110m-coreml',
  'parakeet/parakeet-ultra',
  'other.json',
];
const LEFT = [
  'model-spike',
  'model-spike-assistant.gguf-20261201T101500.json',
  'parakeet/parakeet-tdt-0.6b-v3',
  'speech-spike',
  'speech-spike-v3-20261201T101500.json',
];

it('deletes what the spike pages left, and nothing of the Assistant’s or dictation’s', () => {
  const { fs, left } = caches([...KEPT, ...LEFT]);
  removeSpikeFiles(fs);
  expect([...left]).toEqual(KEPT);
});

it('goes on past what cannot be deleted, and where there is nothing', () => {
  const { fs, left } = caches(LEFT, 'model-spike');
  removeSpikeFiles(fs);
  expect([...left]).toEqual(['model-spike']);
  expect(() => removeSpikeFiles(caches([]).fs)).not.toThrow();
});
