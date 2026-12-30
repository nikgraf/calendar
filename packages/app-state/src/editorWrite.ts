import { errorMessage } from './action.ts';
import type { useBackendMutations } from './hooks.ts';

type Mutations = ReturnType<typeof useBackendMutations>;

/** What a backend call takes. */
export type Payload<Name extends keyof Mutations> = Parameters<Mutations[Name]>[0];

/** The edit both forms have: why the last write was refused, or null for nothing to say. */
interface ErrorEdit {
  readonly kind: 'error';
  readonly message: string | null;
}

/** What an editor gives a write besides its form: its close, the way back to the form, and the backend calls. */
export interface EditorWrite<Edit, Names extends keyof Mutations> {
  readonly edit: (edit: Edit) => void;
  readonly onClose: () => void | Promise<void>;
  readonly writes: Pick<Mutations, Names>;
}

/**
 * A write the backend refused leaves the editor open, with the reason on
 * the form. The last write's own goes as this one begins.
 */
export const orSaidWhy = async (
  edit: (edit: ErrorEdit) => void,
  write: () => Promise<void>,
): Promise<void> => {
  edit({ kind: 'error', message: null });
  try {
    await write();
  } catch (error) {
    edit({ kind: 'error', message: errorMessage(error) });
  }
};
