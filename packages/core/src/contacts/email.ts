/**
 * Good enough to accept a typed invitee: something@something.tld with no
 * whitespace. Google validates for real on insert; this only decides
 * whether Enter/comma/blur turn the text into a chip.
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const isValidEmail = (text: string): boolean => EMAIL.test(text.trim());

/** Identity for dedupe: trimmed + lowercased. */
export const emailKey = (email: string): string => email.trim().toLowerCase();

interface Person {
  readonly displayName?: string | undefined;
  readonly email: string;
}

/**
 * A guest as a list row shows one: the name over its address. An address
 * alone, or a name that is only the address, has no `name` and reads once.
 */
export const nameAndAddress = (person: Person): { address: string; name: string | undefined } => {
  const name = person.displayName?.trim();
  const address = person.email.trim();
  return { address, name: name && emailKey(name) !== emailKey(address) ? name : undefined };
};

/**
 * A guest in a line of text (a chip, a card, a joined list): "Anna Lee
 * (anna@example.com)", so the address a picked name stands for is in
 * sight. Rows put the address under the name instead (`nameAndAddress`).
 */
export const nameWithAddress = (person: Person): string => {
  const { address, name } = nameAndAddress(person);
  return name ? `${name} (${address})` : address;
};
