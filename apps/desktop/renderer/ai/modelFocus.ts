/**
 * Re-check the model server when the window regains focus (it was started
 * meanwhile, or the model pulled onto it) and when the choice changes
 * (Settings › AI Model picked another model while this window was open).
 */
export const onWindowFocus = (onActive: () => void): (() => void) => {
  window.addEventListener('focus', onActive);
  const unsubscribe = window.calendarBridge.onModelProviderChanged(onActive);
  return () => {
    window.removeEventListener('focus', onActive);
    unsubscribe();
  };
};
