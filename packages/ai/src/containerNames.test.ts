import { describe, expect, it } from 'vite-plus/test';
import { nameReadings, namedAmong, shownNames } from './containerNames.ts';

describe('shownNames', () => {
  it('lists the names in the order given, trimmed, one per spelling', () => {
    expect(shownNames([' Work ', 'Family', 'work', 'Café', 'CAFE'])).toEqual([
      'Work',
      'Family',
      'Café',
    ]);
  });

  it('lists nothing where there is no choice: no name, or one', () => {
    expect(shownNames(undefined)).toEqual([]);
    expect(shownNames([])).toEqual([]);
    expect(shownNames(['Work'])).toEqual([]);
    // One spelling twice is one name.
    expect(shownNames(['Work', 'WORK', '  '])).toEqual([]);
  });

  it('leaves a name out that is longer than one is said, and stops at a dozen', () => {
    const long = 'x'.repeat(41);
    expect(shownNames(['Work', long, 'Family'])).toEqual(['Work', 'Family']);
    expect(shownNames(['Work', 'x'.repeat(40)])).toHaveLength(2);
    const many = Array.from({ length: 15 }, (_, index) => `Calendar ${String(index + 1)}`);
    expect(shownNames(many)).toEqual(many.slice(0, 12));
  });

  it('gives back what it is given once it was shown', () => {
    const shown = shownNames([' Work ', 'Family', 'work']);
    expect(shownNames(shown)).toEqual(shown);
  });
});

describe('namedAmong', () => {
  const shown = ['Work', 'Café Roth', 'Familie'];

  it('finds a name whatever its case and accents, and gives it as listed', () => {
    expect(namedAmong('work', shown)).toBe('Work');
    expect(namedAmong(' CAFE ROTH ', shown)).toBe('Café Roth');
  });

  it('finds none for a name that was not listed, a part of one, or no text', () => {
    expect(namedAmong('School', shown)).toBeUndefined();
    expect(namedAmong('Café', shown)).toBeUndefined();
    expect(namedAmong('', shown)).toBeUndefined();
    expect(namedAmong(['Work'], shown)).toBeUndefined();
    expect(namedAmong(undefined, shown)).toBeUndefined();
  });
});

describe('nameReadings', () => {
  it('reads each name once, in the order given, as the prompt meets it', () => {
    const long = `Q1 launch ${'x'.repeat(40)}`;
    expect(nameReadings([' Work ', 'alex@example.com', long, 'work', 'Family'])).toEqual([
      { kind: 'heard', name: 'Work' },
      { kind: 'address', name: 'alex@example.com' },
      { kind: 'long', name: long },
      { kind: 'heard', name: 'Family' },
    ]);
  });

  it('takes only an email address for an address, not any name with an @ in it', () => {
    expect(nameReadings(['Work', 'Kids @ School', 'team@school']).map((each) => each.kind)).toEqual(
      ['heard', 'heard', 'heard'],
    );
    expect(nameReadings(['Work', 'Alex.Lee@Example.co.uk'])[1]?.kind).toBe('address');
  });

  it('says which names fall past the first dozen', () => {
    const many = Array.from({ length: 14 }, (_, index) => `Calendar ${String(index + 1)}`);
    const readings = nameReadings(many);
    expect(readings.filter((reading) => reading.kind === 'heard')).toHaveLength(12);
    expect(readings.slice(12)).toEqual([
      { kind: 'past', name: 'Calendar 13' },
      { kind: 'past', name: 'Calendar 14' },
    ]);
  });

  it('reads nothing where the prompt lists nothing to choose from', () => {
    expect(nameReadings(undefined)).toEqual([]);
    expect(nameReadings(['Work'])).toEqual([]);
    expect(nameReadings(['Work', 'x'.repeat(41)])).toEqual([]);
  });
});
