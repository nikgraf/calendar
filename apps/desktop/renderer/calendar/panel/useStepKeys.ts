import type { useThreadEditor } from '@calendar/app-state';
import { useEffect, useEffectEvent } from 'react';
import { isDialogOpen } from '../../Dialog.tsx';
import { ownsUndo, stepKeyAction, type Typing, typedText, typingBefore } from './stepKeys.ts';

/**
 * ⌘Z and ⇧⌘Z step back and forward through the open editor's steps, from
 * anywhere in the window but a field whose typing they would undo or redo
 * and a dialog (`stepKeyAction`). A key it takes is stopped, so the Edit
 * menu's Undo does not run as well; one it leaves goes on to the menu.
 * What was typed into each field since it took the focus is kept here
 * (`Typing`), from the page's own input events.
 */
export const useStepKeys = (steps: ReturnType<typeof useThreadEditor>['steps']): void => {
  const onKeyDown = useEffectEvent((key: KeyboardEvent, typing: boolean) => {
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
  useEffect(() => {
    const typed = new WeakMap<EventTarget, Typing>();
    // The focus coming to a field: nothing typed into it yet.
    const onFocus = ({ target }: FocusEvent) => {
      if (target) {
        typed.delete(target);
      }
    };
    const onBeforeInput = ({ target }: Event) => {
      const text = typedText(target);
      if (target && text !== undefined) {
        typed.set(target, typingBefore(typed.get(target), text));
      }
    };
    const onInput = ({ target }: Event) => {
      const text = typedText(target);
      const typing = target ? typed.get(target) : undefined;
      if (target && text !== undefined && typing) {
        typed.set(target, { ...typing, last: text });
      }
    };
    const onKey = (key: KeyboardEvent) => {
      const typing = key.target ? typed.get(key.target) : undefined;
      onKeyDown(key, ownsUndo(typedText(key.target), typing, key.shiftKey));
    };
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
