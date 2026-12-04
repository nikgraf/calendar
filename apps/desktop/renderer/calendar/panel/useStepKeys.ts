import type { useThreadEditor } from '@calendar/app-state';
import { useEffect, useEffectEvent } from 'react';
import { isDialogOpen } from '../../Dialog.tsx';
import { ownsUndo, stepKeyAction } from './stepKeys.ts';

/**
 * ⌘Z and ⇧⌘Z step back and forward through the open editor's steps, from
 * anywhere in the window but a field typed in and a dialog
 * (`stepKeyAction`). A key it takes is stopped, so the Edit menu's Undo
 * does not run as well; one it leaves goes on to the menu.
 */
export const useStepKeys = (steps: ReturnType<typeof useThreadEditor>['steps']): void => {
  const onKeyDown = useEffectEvent((key: KeyboardEvent) => {
    const action = stepKeyAction(key, {
      dialog: isDialogOpen(),
      steps,
      typing: ownsUndo(key.target),
    });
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
    const listener = (key: KeyboardEvent) => onKeyDown(key);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
};
