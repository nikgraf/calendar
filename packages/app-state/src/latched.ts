import { useState } from 'react';

/**
 * True from the first render `value` is true on, for as long as the
 * component lives (the Create lesson's demo went on until the model came).
 * Set while rendering, not in an effect: the render that saw `value` true
 * already returns it, with no second commit.
 */
export const useLatched = (value: boolean): boolean => {
  const [latched, setLatched] = useState(value);
  if (value && !latched) {
    setLatched(true);
  }
  return latched || value;
};
