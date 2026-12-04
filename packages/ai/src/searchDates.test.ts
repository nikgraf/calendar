import { describe, expect, it } from 'vite-plus/test';
import { searchDatesIn } from './searchDates.ts';

// A Wednesday.
const TODAY = '2026-10-14';

/** The days the words name, and the words that name them. */
const dates = (phrase: string) => {
  const terms = phrase.split(' ');
  const found = searchDatesIn(terms, TODAY);
  return (
    found && {
      from: found.from,
      to: found.to,
      words: terms.slice(found.first, found.first + found.count).join(' '),
    }
  );
};

describe('searchDatesIn', () => {
  it.each([
    ['standup yesterday', '2026-10-13', '2026-10-13', 'yesterday'],
    ['lunch today', '2026-10-14', '2026-10-14', 'today'],
    ['dinner tonight', '2026-10-14', '2026-10-14', 'tonight'],
    ['call tomorrow', '2026-10-15', '2026-10-15', 'tomorrow'],
    ['Termine morgen', '2026-10-15', '2026-10-15', 'morgen'],
    ['the day after tomorrow', '2026-10-16', '2026-10-16', 'the day after tomorrow'],
    ['vorgestern', '2026-10-12', '2026-10-12', 'vorgestern'],
    ['Termine gestern', '2026-10-13', '2026-10-13', 'gestern'],
    ['this week', '2026-10-12', '2026-10-18', 'this week'],
    ['next week', '2026-10-19', '2026-10-25', 'next week'],
    ['meetings last week', '2026-10-05', '2026-10-11', 'last week'],
    ['letzte Woche', '2026-10-05', '2026-10-11', 'letzte Woche'],
    ['this month', '2026-10-01', '2026-10-31', 'this month'],
    ['lunch with Anna last month', '2026-09-01', '2026-09-30', 'last month'],
    ['letzten Monat', '2026-09-01', '2026-09-30', 'letzten Monat'],
    ['next month', '2026-11-01', '2026-11-30', 'next month'],
    ['this year', '2026-01-01', '2026-12-31', 'this year'],
    ['Zahnarzt heuer', '2026-01-01', '2026-12-31', 'heuer'],
    ['letztes Jahr', '2025-01-01', '2025-12-31', 'letztes Jahr'],
    ['the past 3 days', '2026-10-12', '2026-10-14', 'the past 3 days'],
    ['the last two weeks', '2026-10-01', '2026-10-14', 'the last two weeks'],
    ['die letzten 3 Monate', '2026-07-15', '2026-10-14', 'die letzten 3 Monate'],
    ['dinner last Friday', '2026-10-09', '2026-10-09', 'last Friday'],
    ['last Wednesday', '2026-10-07', '2026-10-07', 'last Wednesday'],
    ['harbour in October', '2026-10-01', '2026-10-31', 'in October'],
    ['im Oktober', '2026-10-01', '2026-10-31', 'im Oktober'],
    ['Skikurs im Jänner', '2026-01-01', '2026-01-31', 'im Jänner'],
    ['last October', '2025-10-01', '2025-10-31', 'last October'],
    ['last March', '2026-03-01', '2026-03-31', 'last March'],
    ['next March', '2027-03-01', '2027-03-31', 'next March'],
    ['trips in may', '2026-05-01', '2026-05-31', 'in may'],
    ['October 2025 review', '2025-10-01', '2025-10-31', 'October 2025'],
    // The words leading into a date are read with it.
    ['lunch in the last month', '2026-09-01', '2026-09-30', 'in the last month'],
    ['Termine im letzten Monat', '2026-09-01', '2026-09-30', 'im letzten Monat'],
    ['in den letzten zwei Wochen', '2026-10-01', '2026-10-14', 'in den letzten zwei Wochen'],
    ['Rechnungen aus dem letzten Jahr', '2025-01-01', '2025-12-31', 'aus dem letzten Jahr'],
    ['für den nächsten Monat', '2026-11-01', '2026-11-30', 'für den nächsten Monat'],
    ['in diesem Jahr', '2026-01-01', '2026-12-31', 'in diesem Jahr'],
    ['gym in the last 30 days', '2026-09-15', '2026-10-14', 'in the last 30 days'],
    ['plans for today', '2026-10-14', '2026-10-14', 'for today'],
    ['May 2025 trips', '2025-05-01', '2025-05-31', 'May 2025'],
  ])('%s', (phrase, from, to, words) => {
    expect(dates(phrase)).toEqual({ from, to, words });
  });

  it.each([
    'harbour',
    'between Monday and Friday',
    'since March',
    'before next week',
    'Oct 20',
    '20. Oktober',
    'today and tomorrow',
    'lunch with June',
    'lunch with Jan',
    'what may happen',
    'events October to November',
    'Oktober bis Dezember',
    'events Friday next week',
    'today through Friday',
    'Termine am Morgen',
    'on Friday',
    'last lunch',
  ])('reads no days from: %s', (phrase) => {
    expect(dates(phrase)).toBeUndefined();
  });

  it('reads a bare "May" as the month where the words are a date', () => {
    expect(searchDatesIn(['May'], TODAY)).toBeUndefined();
    expect(searchDatesIn(['May'], TODAY, { dated: true })).toEqual({
      count: 1,
      first: 0,
      from: '2026-05-01',
      to: '2026-05-31',
    });
  });
});
