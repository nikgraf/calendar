/**
 * `next`, or `state` itself where no field differs. A reducer that ends in
 * it answers an edit that changes nothing with the state it was given, so
 * React goes no further, as after a `useState` set to what it is.
 */
export const unlessSame = <State extends object>(state: State, next: State): State => {
  const before = new Map<string, unknown>(Object.entries(state));
  return Object.entries(next).every(([key, value]) => Object.is(before.get(key), value))
    ? state
    : next;
};
