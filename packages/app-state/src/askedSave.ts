import type { EditorConfirmAnswer, EditorConfirmRequest } from './editorModel.ts';

/** How a Save asks before it writes: false, and nothing is to be written. */
export type SaveAsk = (request: EditorConfirmRequest) => Promise<boolean>;

/** The editor as rendered now: its form as one comparable reading, and the Save that writes it. */
export interface SavedForm {
  readonly form: string;
  readonly save: (ask: SaveAsk) => Promise<void>;
}

/**
 * One press of Save, its questions included. A yes is to the form as it
 * is when given: the Mac asks under a form that can still be edited, and
 * the Save that asked holds the fields as they were when it was pressed.
 * When they changed meanwhile, that one writes nothing and the form as it
 * is now is saved instead, checked and previewed like any other. What was
 * answered yes is not asked again in the same words.
 */
export const runAskedSave = async ({
  confirm,
  latest,
}: {
  readonly confirm: (request: EditorConfirmRequest) => Promise<EditorConfirmAnswer>;
  /** The latest render's form: read again after each answer. */
  readonly latest: () => SavedForm;
}): Promise<void> => {
  const agreed = new Set<string>();
  let again = true;
  while (again) {
    again = false;
    const { form, save } = latest();
    await save(async (request) => {
      const question = `${request.kind}\n${request.summary}`;
      if (agreed.has(question)) {
        return true;
      }
      if (!(await confirm(request))) {
        return false;
      }
      agreed.add(question);
      again = latest().form !== form;
      return !again;
    });
  }
};
