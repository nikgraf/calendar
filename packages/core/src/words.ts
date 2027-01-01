/** "1 guest", "3 guests"; `nouns` is for a plural that is not the noun with an s. */
export const plural = (count: number, noun: string, nouns = `${noun}s`): string =>
  `${count} ${count === 1 ? noun : nouns}`;

/** A clock's or a date's two digits: "07". */
export const pad2 = (value: number): string => String(value).padStart(2, '0');
