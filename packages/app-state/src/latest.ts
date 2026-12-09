import { type RefObject, useLayoutEffect, useRef } from 'react';

/**
 * The latest committed render's `value`, for a handler or an await that
 * outlives the render that made it (a reading that lands seconds later, a
 * timer). Set in a layout effect, not during render: a render React throws
 * away never leaks into it, and every passive effect and event after the
 * commit reads the new value (a child's layout effect runs before it, and
 * reads the last one). Never read it during render.
 */
export const useLatest = <A>(value: A): RefObject<A> => {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
};
