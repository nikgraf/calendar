import { describe, expect, it } from 'vite-plus/test';
import { exampleAddresses, realAddresses, withExampleAddresses } from './addresses.ts';

describe('exampleAddresses', () => {
  it('moves a domain under example.com and keeps its name', () => {
    expect(exampleAddresses('Fragen an bookings@AustrianAirlines.com oder +43 1 234')).toBe(
      'Fragen an bookings@austrianairlines.example.com oder +43 1 234',
    );
    expect(exampleAddresses('kontakt@wien.gv.at.')).toBe('kontakt@wien.gv.example.com.');
  });

  it('leaves the example domains as they are', () => {
    const text = 'ada.lindgren@example.com, team@mail.example.org, x@Example.NET';
    expect(exampleAddresses(text)).toBe(text);
    expect(realAddresses(text)).toBe(0);
  });

  it('takes an example label off a domain that is not one', () => {
    expect(exampleAddresses('info@musterfirma.example.de')).toBe('info@musterfirma.example.com');
    expect(exampleAddresses('info@example.de')).toBe('info@example.com');
  });

  it('reads a domain with umlauts and an address inside escaped JSON', () => {
    expect(exampleAddresses('praxis@zahnärzte-müller.de')).toBe(
      'praxis@zahnärzte-müller.example.com',
    );
    expect(exampleAddresses(String.raw`"Gruß\nwagner@hausverwaltung.de\nTel"`)).toBe(
      String.raw`"Gruß\nwagner@hausverwaltung.example.com\nTel"`,
    );
  });

  it('leaves what is no address', () => {
    const text = 'Meet @ 7, @team, see www.wien.at and 10@5.';
    expect(exampleAddresses(text)).toBe(text);
    expect(realAddresses(text)).toBe(0);
  });

  it('counts the addresses outside the example domains', () => {
    expect(realAddresses('a@b.de, c@example.com, d@e.co.uk')).toBe(2);
  });

  it('rewrites every string of an answer', () => {
    expect(
      withExampleAddresses({
        count: 2,
        texts: ['Mail an anna@kanzlei.at', { note: 'oder max@verein.org' }],
      }),
    ).toEqual({
      count: 2,
      texts: ['Mail an anna@kanzlei.example.com', { note: 'oder max@verein.example.com' }],
    });
  });
});
