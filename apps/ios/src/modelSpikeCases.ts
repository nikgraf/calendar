import { isRecord } from '@calendar/core';

/** A phrase the Model Spike page sends: a model bench case's first one. */
export interface SpikeCase {
  /** The calendars the case's user has, where it lists any: the prompt shows them. */
  readonly calendars?: ReadonlyArray<string>;
  /** The bench case's file name. */
  readonly id: string;
  /** The to-do lists the case's user has, where it lists any. */
  readonly lists?: ReadonlyArray<string>;
  readonly text: string;
}

const names = (value: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(value) ? value.filter((name) => typeof name === 'string') : undefined;

/**
 * The first phrase of every open bench case, from the files under
 * `apps/desktop/e2e/bench/cases/` by path. A recorded phrase is its
 * transcript. A blind case is left out: the page shows each phrase with
 * its answer, and a blind case is one nobody reads (the bench README,
 * Blind cases). So is a case said on a weekday or at a time of day of its
 * own (`saidOn`, `clock`): the phone reads it on its own day and clock.
 */
export const spikeCasesOf = (files: Readonly<Record<string, unknown>>): ReadonlyArray<SpikeCase> =>
  Object.keys(files)
    .sort()
    .flatMap((path): Array<SpikeCase> => {
      const file = files[path];
      if (!isRecord(file) || file['blind'] === true) {
        return [];
      }
      if (file['saidOn'] !== undefined || file['clock'] !== undefined) {
        return [];
      }
      const turn: unknown = Array.isArray(file['turns']) ? file['turns'][0] : undefined;
      const input = isRecord(turn) ? turn['input'] : undefined;
      const text = isRecord(input) ? (input['text'] ?? input['transcript']) : undefined;
      if (typeof text !== 'string') {
        return [];
      }
      const calendars = names(file['calendars']);
      const lists = names(file['lists']);
      return [
        {
          ...(calendars === undefined ? {} : { calendars }),
          id: (path.split('/').pop() ?? path).replace(/\.json$/u, ''),
          ...(lists === undefined ? {} : { lists }),
          text,
        },
      ];
    });
