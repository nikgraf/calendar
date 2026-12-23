import { describe, expect, it } from 'vite-plus/test';
import { runAskedSave, type SaveAsk } from './askedSave.ts';
import type { EditorConfirmRequest } from './editorModel.ts';

const question = (summary: string): EditorConfirmRequest => ({
  kind: 'allEvents',
  subject: 'event',
  summary,
});

/**
 * An editor whose Save asks `questions` about the form and then writes
 * it; `answer` is given each question, and may edit the form first.
 */
const editor = (
  questions: (form: string) => ReadonlyArray<string>,
  answer: (summary: string, edit: (form: string) => void) => boolean,
) => {
  let form = 'as pressed';
  const asked: Array<string> = [];
  const written: Array<string> = [];
  // As a render does: each reading holds the form as it was then.
  const latest = () => {
    const shown = form;
    return {
      form: shown,
      save: async (ask: SaveAsk) => {
        for (const summary of questions(shown)) {
          if (!(await ask(question(summary)))) {
            return;
          }
        }
        written.push(shown);
      },
    };
  };
  const confirm = async ({ summary }: EditorConfirmRequest) => {
    asked.push(summary);
    return answer(summary, (next) => {
      form = next;
    });
  };
  return { asked, run: () => runAskedSave({ confirm, latest }), written };
};

describe('runAskedSave', () => {
  it('writes the form once each question is answered yes, and nothing on a no', async () => {
    const yes = editor(
      () => ['drops a guest', 'undoes a change'],
      () => true,
    );
    await yes.run();
    expect(yes.asked).toEqual(['drops a guest', 'undoes a change']);
    expect(yes.written).toEqual(['as pressed']);

    const no = editor(
      () => ['drops a guest', 'undoes a change'],
      (summary) => summary === 'drops a guest',
    );
    await no.run();
    expect(no.written).toEqual([]);
  });

  it('writes the form as it is when the yes is given, without asking the same again', async () => {
    const { asked, run, written } = editor(
      () => ['undoes a change'],
      (_summary, edit) => {
        edit('renamed');
        return true;
      },
    );
    await run();
    expect(written).toEqual(['renamed']);
    expect(asked).toEqual(['undoes a change']);
  });

  it('asks what the changed form loses besides', async () => {
    const { asked, run, written } = editor(
      (form) => (form === 'as pressed' ? ['drops a guest'] : ['drops a guest', 'drops the link']),
      (summary, edit) => {
        edit('with a link');
        return summary === 'drops a guest';
      },
    );
    await run();
    expect(asked).toEqual(['drops a guest', 'drops the link']);
    expect(written).toEqual([]);
  });

  it('a no over a changed form writes nothing', async () => {
    const { run, written } = editor(
      () => ['undoes a change'],
      (_summary, edit) => {
        edit('renamed');
        return false;
      },
    );
    await run();
    expect(written).toEqual([]);
  });
});
