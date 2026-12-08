/**
 * Every email address in the training data is at an example domain, the
 * ones RFC 2606 keeps for this (`example.com`, `.org`, `.net` and what lies
 * under them), whatever a model wrote. The data is published, and an
 * address a model makes up may be a real one: v6's generator was told to
 * write `first.last@example.com` and still wrote 198 others into the
 * capture texts, at real companies' domains among them. So code holds the
 * rule, not the brief.
 */

/** An address's domain: the part after an `@` that follows a character of a local part. */
const DOMAIN = /(?<=[\p{L}\p{N}._%+-]@)(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]*/gu;

const EXAMPLE = /(?:^|\.)example\.(?:com|net|org)$/u;

/**
 * The domain under `example.com`, its own name kept so a text still reads
 * as it did: `austrianairlines.com` becomes `austrianairlines.example.com`.
 * Its last label goes, and an `example` among the others with it, so
 * `musterfirma.example.de` becomes `musterfirma.example.com`.
 */
const exampleDomain = (domain: string): string => {
  const lower = domain.toLowerCase();
  if (EXAMPLE.test(lower)) {
    return domain;
  }
  const kept = lower
    .split('.')
    .slice(0, -1)
    .filter((label) => label !== 'example');
  return [...kept, 'example', 'com'].join('.');
};

/** The text with every address's domain moved under `example.com`. */
export const exampleAddresses = (text: string): string => text.replaceAll(DOMAIN, exampleDomain);

/** How many addresses in the text are outside the example domains. */
export const realAddresses = (text: string): number =>
  [...text.matchAll(DOMAIN)].filter(([domain]) => !EXAMPLE.test(domain.toLowerCase())).length;

/** The same for every string in an answer, however deep. */
export const withExampleAddresses = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return exampleAddresses(value);
  }
  if (Array.isArray(value)) {
    return value.map(withExampleAddresses);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, withExampleAddresses(inner)]),
    );
  }
  return value;
};
