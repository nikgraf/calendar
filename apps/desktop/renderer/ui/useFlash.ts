import type { FlashField, StepField } from '@calendar/app-state';
import { createContext, type RefCallback, useCallback, useContext } from 'react';

/**
 * A tint behind an element the step on show changed, in the `highlight`
 * token: the element carries `data-marked` while `key` is not null, and
 * the stylesheet tints it (App.css), so the mark follows the appearance
 * when that changes under it. A color change, not movement, so reduced
 * motion keeps it. A ref callback, not an effect on the key: a field
 * drawn only in its mode (an event's hours) is drawn a commit after the
 * step's key arrives, and takes its mark as it is drawn.
 */
export const useFlash = <T extends HTMLElement>(key: string | null): RefCallback<T> =>
  useCallback(
    (element: T | null) => {
      if (key === null || element === null) {
        return undefined;
      }
      element.dataset['marked'] = '';
      return () => {
        delete element.dataset['marked'];
      };
    },
    [key],
  );

/**
 * What the editor's form marks: the fields the step on show changed
 * (`useThreadEditor().marks`), kept until another step is shown.
 */
export interface FieldMarks {
  readonly fields: ReadonlySet<StepField>;
  readonly key: string;
}

/** The editor's marks, for its form's fields. */
export const FieldFlashContext = createContext<FieldMarks | null>(null);

/** A ref whose element stays marked while the step on show changed `field`; null names no field. */
export const useFieldFlash = <T extends HTMLElement>(field: FlashField | null): RefCallback<T> => {
  const marks = useContext(FieldFlashContext);
  return useFlash<T>(marks && field !== null && marks.fields.has(field) ? marks.key : null);
};
