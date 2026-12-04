import type { useThreadEditor } from '@calendar/app-state';
import { useEffect, useEffectEvent, useRef } from 'react';
import { isDialogOpen } from '../../Dialog.tsx';
import {
  type FieldEvent,
  fieldTyping,
  noTyping,
  ownsUndo,
  stepKeyAction,
  typedText,
} from './stepKeys.ts';

/**
 * ⌘Z and ⇧⌘Z step back and forward through the open editor's steps, from
 * anywhere in the window but a field whose typing they would undo or redo
 * and a dialog (`stepKeyAction`). A key it takes is stopped, so the Edit
 * menu's Undo does not run as well; one it leaves goes on to the menu.
 * What was typed into the focused field is kept here (`fieldTyping`),
 * from the page's own events, and let go of whenever the app writes the
 * fields: while a phrase is read or a step taken in (the steps locked),
 * and as an older step goes on show or off it.
 */
export const useStepKeys = (steps: ReturnType<typeof useThreadEditor>['steps']): void => {
  const typed = useRef(noTyping);
  const onKeyDown = useEffectEvent((key: KeyboardEvent) => {
    const typing = ownsUndo(typed.current, key.target, key.shiftKey);
    const action = stepKeyAction(key, { dialog: isDialogOpen(), steps, typing });
    if (action === 'pass') {
      return;
    }
    key.preventDefault();
    if (action === 'back') {
      steps.back();
    } else if (action === 'forward') {
      steps.forward();
    }
  });
  const previewing = steps.at < steps.of;
  useEffect(() => {
    typed.current = fieldTyping(typed.current, { kind: 'reset' });
  }, [steps.locked, previewing]);
  useEffect(() => {
    const take = (event: FieldEvent) => {
      typed.current = fieldTyping(typed.current, event);
    };
    const onFocus = ({ target }: FocusEvent) => {
      if (target) {
        take({ field: target, kind: 'focus' });
      }
    };
    const onBeforeInput = ({ target }: Event) => {
      const text = typedText(target);
      if (target && text !== undefined) {
        take({ field: target, kind: 'beforeinput', text });
      }
    };
    const onInput = (input: Event) => {
      const text = typedText(input.target);
      if (input.target && text !== undefined) {
        const undo = (input as Partial<InputEvent>).inputType === 'historyUndo';
        take({ field: input.target, kind: 'input', text, undo });
      }
    };
    const onKey = (key: KeyboardEvent) => onKeyDown(key);
    window.addEventListener('focusin', onFocus);
    window.addEventListener('beforeinput', onBeforeInput);
    window.addEventListener('input', onInput);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('beforeinput', onBeforeInput);
      window.removeEventListener('input', onInput);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
};
