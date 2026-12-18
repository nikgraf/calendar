import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { describe, it } from 'vite-plus/test';
import plugin from './solunivo.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const rule = plugin.rules['no-class-selector'];
if (!rule) {
  throw new Error('solunivo/no-class-selector is not registered');
}

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' }, sourceType: 'module' },
});

const classSelector = (selector: string) => ({ data: { selector }, messageId: 'classSelector' });

tester.run('no-class-selector', rule, {
  invalid: [
    // The page kit, the harness and the DOM, each with the first argument.
    { code: `$.el('.overflow-y-scroll');`, errors: [classSelector('.overflow-y-scroll')] },
    { code: `cdp.locate('.relative.grid');`, errors: [classSelector('.relative.grid')] },
    {
      code: `cdp.wheelBurst('.overflow-y-scroll', { count: 12 });`,
      errors: [classSelector('.overflow-y-scroll')],
    },
    {
      code: `document.querySelector('.overflow-hidden > .grid:not(.relative)');`,
      errors: [classSelector('.overflow-hidden > .grid:not(.relative)')],
    },
    { code: `row.closest('li.active');`, errors: [classSelector('li.active')] },
    {
      code: `$.el('[data-testid="week-grid"]').matches(':not(.hidden)');`,
      errors: [classSelector(':not(.hidden)')],
    },
    // A template reads with a placeholder for each part.
    { code: 'const id = 1; $.all(`.row-${id}`);', errors: [classSelector('.row-x')] },
    // A const, reported once where it is written.
    {
      code: `const GRID = '.relative.grid'; $.el(GRID); $.count(GRID);`,
      errors: [{ ...classSelector('.relative.grid'), column: 13 }],
    },
    // A const inside a template, and a typed one: read in its place.
    {
      code: 'const ROW = \'.row\' as const; $.el(`${ROW} [data-testid="title"]`);',
      errors: [classSelector('.row [data-testid="title"]')],
    },
    // Either side of a choice inside a template.
    {
      code: "$.el(`[data-testid=\"list\"] ${open ? '.open' : '[data-open]'}`);",
      errors: [classSelector('[data-testid="list"] .open')],
    },
    // Either side of a choice.
    {
      code: `cdp.locate(narrow ? '[data-testid="rail"]' : '.sidebar');`,
      errors: [classSelector('.sidebar')],
    },
    // A helper's `selector` parameter, called itself.
    {
      code: `const clickNth = async (selector: string, index: number) => {}; await clickNth('.chip', 1);`,
      errors: [classSelector('.chip')],
    },
    {
      code: `function click(cdp: Cdp, selector: string) {} click(app.cdp, '.chip');`,
      errors: [classSelector('.chip')],
    },
    // A page function's, after `$`.
    {
      code: `const boxOf = ($: PageKit, selector: string) => $.el(selector); await cdp.evaluate(boxOf, '.grid');`,
      errors: [classSelector('.grid')],
    },
    {
      code: `await cdp.waitUntil(($, selector: string) => $.has(selector), '.grid');`,
      errors: [classSelector('.grid')],
    },
    // After options, after a second page function, and before an object argument.
    {
      code: `await cdp.waitUntil({ timeoutMs: 1000 }, ($, selector: string) => $.has(selector), '.grid');`,
      errors: [classSelector('.grid')],
    },
    {
      code: `await cdp.noteWhen(($, selector: string) => $.has(selector), ($, selector: string) => $.text(selector), '.toast');`,
      errors: [classSelector('.toast')],
    },
    {
      code: `await cdp.evaluate(($, box: object, selector: string) => $.el(selector), { top: 1 }, '.grid');`,
      errors: [classSelector('.grid')],
    },
    // locate's other selector.
    {
      code: `await cdp.locate('[data-testid="chip"]', { avoid: '.icon' });`,
      errors: [classSelector('.icon')],
    },
    // The class attribute, matched as a word, a part or whole.
    {
      code: `$.el('[class~="overflow-y-scroll"]');`,
      errors: [classSelector('[class~="overflow-y-scroll"]')],
    },
    {
      code: `$.el('[data-testid="week-view"] [CLASS*="relative grid"]');`,
      errors: [classSelector('[data-testid="week-view"] [CLASS*="relative grid"]')],
    },
  ],
  valid: [
    `$.el('[data-testid="week-grid"]');`,
    `$.all('[data-testid="week-grid"] > [data-day]');`,
    'const day = "2026-12-18"; $.el(`[data-testid="week-grid"] [data-day="${day}"]`);',
    // A part in an attribute's value stays in it: Google calendar ids are emails.
    'const SHARED = \'team@group.calendar.google.com\'; $.el(`[data-testid="sidebar-calendar-${SHARED}"]`);',
    "$.el(`[title=\"${narrow ? 'a.b' : 'c'}\"]`);",
    // A dot inside an attribute's value, or escaped.
    `$.el('[title="Lunch.Then coffee"]');`,
    `$.el('[href$=".ics"]');`,
    String.raw`$.el('#a\\.b');`,
    // An attribute whose name only starts with "class".
    `$.el('[data-class="x"], [classname="x"]');`,
    `$.text('h1');`,
    `$.has('[title^="Standup meeting"]');`,
    // Strings that are not selectors.
    `path.endsWith('.json');`,
    `writeFileSync('settings.json', '{}');`,
    `cdp.type('[data-testid="title"]', 'Lunch.then coffee');`,
    `const save = (file: string) => file; save('.png');`,
    // The kit's names on anything but `$` are not queries.
    `new Set(['.png']).has('.png');`,
    // A selector passed on, or a parameter: read where it is written.
    `const boxOf = ($: PageKit, selector: string) => $.el(selector);`,
    // Names that go round in circles end (a crash would stop the whole lint run).
    `const a = b; const b = a; a('.grid'); $.el(a);`,
    `let grid = '.relative.grid'; grid = '[data-testid="week-grid"]'; $.el(grid);`,
  ],
});
