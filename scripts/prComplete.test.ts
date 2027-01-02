import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  addedRecords,
  type ChangedFile,
  checkedCode,
  codeChanged,
  type CodeCheck,
  completeStatus,
  filesToCheck,
  HOOK_CHECK,
  missingParts,
  type OwedCheck,
  PLACEHOLDERS,
  PROTOCOL_CHECK,
  type PullRequest,
  touchedPlatforms,
  type VerdictInputs,
  verdictInputsChanged,
} from './prComplete.ts';

const shot = (file: string) =>
  `<img width="300" src="https://github.com/nikgraf/calendar/blob/pr-screenshots/todo-x/${file}?raw=true">`;

const body = (userSection: string, rest = '') => `Closing an edited editor asks first.

## What changes for the user

${userSection}

## Try it

**Desktop and iOS:** the branch from source.

1. Open an event, change its title, press Cancel.
2. **You should see:** a question before the draft goes.

## Decisions

- **One gate.** Every way off the panel goes through it.

## Tests

<details>
<summary>The gate is green.</summary>

- **Gate:** green.

</details>

## After review (Claude Opus 5.5, xhigh)

- **Round 1** found nothing.

## After review (Codex, gpt-6-astra, xhigh)

- **Round 1** found nothing.
${rest}`;

const complete: PullRequest = {
  body: body(
    '- **Cancel asks first (iOS, Desktop).** Before, it dropped the draft.\n\nNothing visible: …',
  ),
  branch: 'todo/discard-confirm',
  checks: [],
  decisionsAdded: [['- **Closing an edited editor asks first** (#333): …']],
  files: ['packages/core/src/editor.ts'],
  number: 333,
};

/** A decisions record of this many lines. */
const record = (lines: number) => [
  '- **Closing an edited editor asks first** (#333) — the editor',
  ...Array.from(
    { length: lines - 1 },
    (_, line) => `  compares its form, line ${String(line + 2)}.`,
  ),
];

/** A text of this many words. */
const words = (count: number) => Array.from({ length: count }, () => 'word').join(' ');

/** The complete body with these lines as its Codex review. */
const codex = (lines: string) =>
  complete.body.replace(/(## After review \(Codex[^\n]*\n\n)[\s\S]*$/, `$1${lines}\n`);

/** The section of unfixed findings with these entries. */
const unfixedSection = (entries: string) =>
  `## Not fixed, your call\n\nReal review findings, judged not worth fixing in this PR.\n\n${entries}`;

/** A body with that section where it belongs, right after the decisions. */
const withUnfixed = (entries: string, text: string) =>
  text.replace('## Tests', `${unfixedSection(entries)}\n\n## Tests`);

/** One entry of that section, for the Codex finding of this number. */
const entry = (number: number) =>
  `${String(number)}. **An edit is dropped.** (Codex ${String(number)})\n   - **Needs:** two devices.\n   - **Then:** the edit is lost.\n   - **Fix:** a new op state.`;

/** What the check says of a review section's list item that has no outcome. */
const bare = (line: string) => [
  `A list item of a review section is a finding that starts with its outcome (**Fixed**, **Not fixed** or **Not a bug**), or a round's own line: "${line}"`,
];

describe('missingParts', () => {
  it('passes a complete PR', () => {
    expect(missingParts(complete)).toEqual([]);
  });

  it('wants the user section first, after an opening line', () => {
    expect(
      missingParts({
        ...complete,
        body: complete.body.replace('Closing an edited editor asks first.\n', ''),
      }),
    ).toEqual([
      'The body opens with a line on what the PR does, before "## What changes for the user".',
    ]);
    const decisionsFirst = complete.body.replace(
      '## What changes for the user',
      '## Decisions\n\n- x\n\n## What changes for the user',
    );
    expect(missingParts({ ...complete, body: decisionsFirst })).toEqual([
      '"## What changes for the user" is the first section.',
    ]);
    expect(
      missingParts({
        ...complete,
        body: complete.body.replace('## What changes for the user', '## Summary'),
      }),
    ).toEqual(['No "## What changes for the user" section.']);
  });

  it('wants both review stages', () => {
    const noCodex = complete.body.replace(/## After review \(Codex[\s\S]*$/, '');
    expect(missingParts({ ...complete, body: noCodex })).toEqual([
      'No Codex round recorded: at least one is owed, in "## After review (Codex …)".',
    ]);
    const noClaude = complete.body.replace('## After review (Claude Opus 5.5, xhigh)', '## Notes');
    expect(missingParts({ ...complete, body: noClaude })).toEqual([
      'No Claude Opus round recorded: the Opus rounds are owed, in "## After review (Claude Opus …)".',
    ]);
  });

  it('takes one review section that names both reviewers', () => {
    const together = complete.body.replace(
      /## After review \(Claude[\s\S]*$/,
      '## After review\n\n**Claude Opus 5.5 (xhigh), round 1.** All fixed.\n\n**Codex (gpt-6-astra, xhigh), round 1.** Clean.\n',
    );
    expect(missingParts({ ...complete, body: together })).toEqual([]);
    const opusOnly = together.replace(/\*\*Codex[^\n]*\n/, '');
    expect(missingParts({ ...complete, body: opusOnly })).toEqual([
      'No Codex round recorded: at least one is owed, in "## After review (Codex …)".',
    ]);
    // A reviewer named outside a review section does not count.
    expect(
      missingParts({ ...complete, body: `${opusOnly}\n## Tests again\n\nCodex ran nothing.\n` }),
    ).toHaveLength(1);
  });

  it('fails a body that keeps the template’s placeholders or an empty review section', () => {
    const template = readFileSync(
      join(import.meta.dirname, '..', '.github', 'pull_request_template.md'),
      'utf8',
    );
    // Both ways, so a template edit can't leave the check behind: every
    // placeholder is the template's, and every template line to replace
    // (outside comments, not a heading, not a line one keeps) has one.
    for (const text of PLACEHOLDERS) {
      expect(template).toContain(text);
    }
    const kept = ['**Gate:**', '<details>', '</details>'];
    const toReplace = template
      .replaceAll(/<!--[\s\S]*?-->/g, '')
      .split('\n')
      .filter(
        (line) =>
          line.trim() !== '' && !line.startsWith('#') && !kept.some((text) => line.includes(text)),
      );
    for (const line of toReplace) {
      expect(
        PLACEHOLDERS.some((text) => line.includes(text)),
        line,
      ).toBe(true);
    }
    expect(
      missingParts({ ...complete, body: template, files: [] }).filter((part) =>
        part.startsWith('The body still holds'),
      ),
    ).toHaveLength(PLACEHOLDERS.length);
    const emptyCodex = complete.body.replace(/(## After review \(Codex[^\n]*\n)[\s\S]*$/, '$1\n');
    expect(missingParts({ ...complete, body: emptyCodex })).toEqual([
      'No Codex round recorded: at least one is owed, in "## After review (Codex …)".',
      '"## After review (Codex, gpt-6-astra, xhigh)" is empty: say what each round found.',
    ]);
  });

  it('counts a reviewer only by a heading or a round that names it', () => {
    const together = (lines: string) =>
      complete.body.replace(/## After review \(Claude[\s\S]*$/, `## After review\n\n${lines}\n`);
    // The forms older PRs used.
    for (const lines of [
      '- **Opus (xhigh), round 1:** ten findings.\n- **Codex gpt-6-astra (xhigh), round 1:** one.',
      '**Claude Opus 5.5 (xhigh) and Codex (gpt-6-astra, xhigh), round 1.** All fixed.',
      '- Opus-level self round (xhigh): 11 findings, all fixed.\n- Codex round 2: 5 P2, all fixed.',
    ]) {
      expect(missingParts({ ...complete, body: together(lines) })).toEqual([]);
    }
    // A mention is no round.
    expect(
      missingParts({
        ...complete,
        body: together('**Claude Opus 5.5 (xhigh), round 1.** Clean. Codex has not run yet.'),
      }),
    ).toEqual(['No Codex round recorded: at least one is owed, in "## After review (Codex …)".']);
    const codexOnly = complete.body.replace(
      /## After review \(Claude[\s\S]*$/,
      '## After review (Codex, gpt-6-astra, xhigh)\n\n- **Round 1** found nothing. The Opus round is pending.\n',
    );
    expect(missingParts({ ...complete, body: codexOnly })).toEqual([
      'No Claude Opus round recorded: the Opus rounds are owed, in "## After review (Claude Opus …)".',
      'A review section says a round has not run: "- **Round 1** found nothing. The Opus round is pending."',
    ]);
  });

  it('wants the opening short', () => {
    const opens = (opening: string) =>
      complete.body.replace('Closing an edited editor asks first.', opening);
    expect(missingParts({ ...complete, body: opens(`${words(25)}.`) })).toEqual([]);
    expect(missingParts({ ...complete, body: opens(`${words(20)}.\n\n${words(6)}.`) })).toEqual([
      'The opening is one short sentence in plain words, 25 words at most; it has 26.',
    ]);
  });

  it('wants the steps to try it, or a line on why there are none', () => {
    const tryIt = (text: string) =>
      complete.body.replace(/(## Try it\n)[\s\S]*?(## Decisions)/, `$1\n${text}\n$2`);
    const owed = [
      'No "## Try it" section with the steps to try the change by hand; a change with none says "Nothing to try: <why>."',
    ];
    expect(missingParts({ ...complete, body: tryIt('') })).toEqual(owed);
    expect(
      missingParts({ ...complete, body: complete.body.replace('## Try it', '## Steps') }),
    ).toEqual(owed);
    expect(
      missingParts({ ...complete, body: tryIt('Nothing to try: only the review docs change.\n') }),
    ).toEqual([]);
  });

  it('wants the tests collapsed under a summary', () => {
    const tests = (text: string) =>
      complete.body.replace(/(## Tests\n)[\s\S]*?(## After review)/, `$1\n${text}\n\n$2`);
    const owed = [
      '"## Tests" is collapsed: all of it goes in <details>…</details>, under a one-line <summary> on what ran.',
    ];
    expect(missingParts({ ...complete, body: tests('- **Gate:** green.') })).toEqual(owed);
    // Left open, it would fold the reviews away with it.
    expect(
      missingParts({
        ...complete,
        body: tests('<details>\n<summary>Green.</summary>\n\n- **Gate:** green.'),
      }),
    ).toEqual(owed);
    expect(
      missingParts({
        ...complete,
        body: tests('<details>\n<summary> </summary>\n\n- **Gate:** green.\n\n</details>'),
      }),
    ).toEqual(owed);
    // An open list beside a folded log is not collapsed.
    expect(
      missingParts({
        ...complete,
        body: tests('- **Gate:** green.\n\n<details>\n<summary>Log</summary>\n\nok\n\n</details>'),
      }),
    ).toEqual(owed);
    expect(
      missingParts({
        ...complete,
        body: tests(
          '<details>\n<summary>Unit</summary>\n\nok\n\n</details>\n\n- **Gate:** green.\n\n<details>\n<summary>Log</summary>\n\nok\n\n</details>',
        ),
      }),
    ).toEqual(owed);
    // A folded log inside the block stays inside it.
    expect(
      missingParts({
        ...complete,
        body: tests(
          '<details>\n<summary>Green.</summary>\n\n- **Gate:** green.\n\n<details>\n<summary>Log</summary>\n\nok\n\n</details>\n\n</details>',
        ),
      }),
    ).toEqual([]);
    // A tag named in inline code is no tag.
    expect(
      missingParts({
        ...complete,
        body: tests(
          '<details>\n<summary>Green.</summary>\n\n- **Unit:** an unmatched `<details>` fails.\n\n</details>',
        ),
      }),
    ).toEqual([]);
    for (const summary of [
      '4 unit tests; the gate is green.',
      '4 unit tests; <code>pnpm test</code> is green.',
    ]) {
      expect(
        missingParts({
          ...complete,
          body: tests(
            `<details>\n<summary>${summary}</summary>\n\n- **Gate:** green.\n\n</details>`,
          ),
        }),
      ).toEqual([]);
    }
  });

  describe('findings', () => {
    const round = [
      '**Round 1** found three.',
      '',
      '1. **Fixed** in `c41f09aa`: a guest was sent twice. The op keeps its id.',
      '2. **Not fixed**: an edit is dropped. It is listed under "Not fixed, your call".',
      '3. **Not a bug**: "the fake never answers 410". It does.',
      '',
      '**Round 2** found nothing.',
    ].join('\n');

    it('passes every finding with its outcome, the unfixed ones listed after the decisions', () => {
      expect(missingParts({ ...complete, body: withUnfixed(entry(2), codex(round)) })).toEqual([]);
    });

    it('wants an outcome at the start of every list item that is not a round’s own line', () => {
      for (const [lines, line] of [
        [
          '**Round 1** found one.\n\n1. **A guest was sent twice.** Fixed in `c41f09aa`.',
          '1. **A guest was sent twice.** Fixed in `c41f09aa`.',
        ],
        // Under a round's bullet, numbered or not, bold or not.
        [
          '- **Round 1** found one.\n  1. **Left as is**: an edit is dropped.',
          '1. **Left as is**: an edit is dropped.',
        ],
        [
          '- **Round 1** found one, fixed in `c41f09aa`:\n  - A guest was sent twice.',
          '- A guest was sent twice.',
        ],
        // The line older bodies ended a section with.
        [
          '- **Round 1** found nothing.\n- Left as is: an edit is dropped, rare.',
          '- Left as is: an edit is dropped, rare.',
        ],
      ] as const) {
        expect(missingParts({ ...complete, body: codex(lines) })).toEqual(bare(line));
      }
      // A round's own line is none, however it names the round.
      expect(
        missingParts({
          ...complete,
          body: codex('- **Round 1** found one.\n  1. **Fixed** in `c41f09aa`: sent twice.'),
        }),
      ).toEqual([]);
    });

    it('wants each finding left unfixed listed in the section after the decisions', () => {
      expect(missingParts({ ...complete, body: codex(round) })).toEqual([
        'No "## Not fixed, your call" section after "## Decisions", though the reviews mark 1 **Not fixed**.',
      ]);
      const two = round.replace('3. **Not a bug**', '3. **Not fixed**');
      expect(missingParts({ ...complete, body: withUnfixed(entry(2), codex(two)) })).toEqual([
        'Every finding left unfixed has one entry of its own: the reviews mark 2 **Not fixed**, "## Not fixed, your call" lists 1.',
      ]);
      expect(
        missingParts({ ...complete, body: withUnfixed(`${entry(2)}\n${entry(3)}`, codex(two)) }),
      ).toEqual([]);
      // A section left from the template, or a finding fixed since.
      expect(missingParts({ ...complete, body: withUnfixed(entry(2), complete.body) })).toEqual([
        'Every finding left unfixed has one entry of its own: the reviews mark 0 **Not fixed**, "## Not fixed, your call" lists 1.',
      ]);
    });

    it('counts a finding left unfixed under any list marker, at any indent', () => {
      for (const lines of [
        '**Round 1** found one.\n\n- **Not fixed**: an edit is dropped.',
        '- **Round 1** found one.\n  1. **Not fixed**: an edit is dropped.',
        // The colon inside the bold, as the template's other labels have it.
        '**Round 1** found one.\n\n1. **Not fixed:** an edit is dropped.',
      ]) {
        expect(missingParts({ ...complete, body: codex(lines) })).toEqual([
          'No "## Not fixed, your call" section after "## Decisions", though the reviews mark 1 **Not fixed**.',
        ]);
        expect(missingParts({ ...complete, body: withUnfixed(entry(1), codex(lines)) })).toEqual(
          [],
        );
      }
    });

    it('fails that section once it lists nothing', () => {
      // Every finding in it was fixed since, and the heading stayed.
      expect(missingParts({ ...complete, body: withUnfixed('', complete.body) })).toEqual([
        '"## Not fixed, your call" lists no finding: it goes when every real finding was fixed.',
      ]);
    });

    it('reads no section or finding out of a fenced example', () => {
      const example = [
        '```md',
        '## Not fixed, your call',
        '',
        entry(2),
        '',
        '## After review (Codex, gpt-6-astra, xhigh)',
        '',
        '- A guest was sent twice.',
        '```',
      ].join('\n');
      expect(
        missingParts({
          ...complete,
          body: complete.body.replace('## Try it', `${example}\n\n## Try it`),
        }),
      ).toEqual([]);
    });

    it('reads none out of a fence inside a longer fence, or out of an indented one', () => {
      const nested = [
        '````md',
        'The form:',
        '```md',
        '## After review (Codex, gpt-6-astra, xhigh)',
        '',
        '1. **Not fixed**: an edit is dropped.',
        '```',
        '````',
      ].join('\n');
      expect(
        missingParts({
          ...complete,
          body: complete.body.replace('## Try it', `${nested}\n\n## Try it`),
        }),
      ).toEqual([]);
      // A snippet under a finding, indented with it.
      expect(
        missingParts({
          ...complete,
          body: codex(
            '**Round 1** found one.\n\n1. **Fixed** in `c41f09aa`: the list was read twice.\n\n   ```md\n   - a line of the list\n   ```',
          ),
        }),
      ).toEqual([]);
    });

    it('reads a list numbered "1)" as it reads "1."', () => {
      const lines = '**Round 1** found one.\n\n1) **Not fixed**: an edit is dropped.';
      expect(missingParts({ ...complete, body: codex(lines) })).toEqual([
        'No "## Not fixed, your call" section after "## Decisions", though the reviews mark 1 **Not fixed**.',
      ]);
      expect(
        missingParts({
          ...complete,
          body: withUnfixed(entry(1).replace('1.', '1)'), codex(lines)),
        }),
      ).toEqual([]);
    });

    it('ends a fenced example only at a bare fence', () => {
      // "```ts" inside the example is a line of it, as Markdown has it.
      expect(
        missingParts({
          ...complete,
          body: codex(
            '**Round 1** found one.\n\n1. **Fixed** in `c41f09aa`: the doc showed a broken fence.\n\n```md\n```ts\n- a line of the example\n```',
          ),
        }),
      ).toEqual([]);
    });

    it('wants that section right after the decisions', () => {
      const misplaced = '"## Not fixed, your call" comes right after "## Decisions".';
      // Above the decisions, or below the tests.
      for (const heading of ['## Try it', '## After review (Claude']) {
        expect(
          missingParts({
            ...complete,
            body: codex(round).replace(heading, `${unfixedSection(entry(2))}\n\n${heading}`),
          }),
        ).toEqual([misplaced]);
      }
      // At the top, it also takes the user section's place.
      expect(
        missingParts({
          ...complete,
          body: codex(round).replace(
            '## What changes for the user',
            `${unfixedSection(entry(2))}\n\n## What changes for the user`,
          ),
        }),
      ).toEqual(['"## What changes for the user" is the first section.', misplaced]);
      // A body with no decisions has no place for it.
      expect(
        missingParts({
          ...complete,
          body: withUnfixed(entry(2), codex(round)).replace('## Decisions', '## Notes'),
        }),
      ).toEqual([misplaced]);
    });
  });

  it('fails an empty user section and an empty review section under any review heading', () => {
    expect(
      missingParts({
        ...complete,
        body: complete.body.replace(
          /(## What changes for the user\n)[\s\S]*?(## Try it)/,
          '$1\n$2',
        ),
      }),
    ).toEqual([
      '"## What changes for the user" is empty: a change with nothing visible says so in one line.',
    ]);
    const emptyReviews = complete.body.replace(
      /## After review \(Claude[\s\S]*$/,
      '## Reviews (Claude Opus, Codex)\n\n',
    );
    expect(missingParts({ ...complete, body: emptyReviews })).toEqual([
      'No Claude Opus round recorded: the Opus rounds are owed, in "## After review (Claude Opus …)".',
      'No Codex round recorded: at least one is owed, in "## After review (Codex …)".',
      '"## Reviews (Claude Opus, Codex)" is empty: say what each round found.',
    ]);
  });

  it('fails a review heading or line that says a round has not run', () => {
    const pendingHeading = complete.body.replace(
      /## After review \(Codex[\s\S]*$/,
      '## After review (Codex round pending)\n\nUsage limit; retry tomorrow.\n',
    );
    expect(missingParts({ ...complete, body: pendingHeading })).toEqual([
      'No Codex round recorded: at least one is owed, in "## After review (Codex …)".',
      'A review section says a round has not run: "After review (Codex round pending)"',
    ]);
  });

  it('fails a review section that says a round has not run', () => {
    const codexSays = (line: string) =>
      complete.body.replace(/(## After review \(Codex[^\n]*\n\n)[\s\S]*$/, `$1${line}\n`);
    // A section that records no round is no round.
    expect(missingParts({ ...complete, body: codexSays('Codex has not run yet.') })).toEqual([
      'No Codex round recorded: at least one is owed, in "## After review (Codex …)".',
    ]);
    for (const line of [
      '- **Round 1** pending: usage limit until 15:00.',
      'The round is pending.',
    ]) {
      expect(missingParts({ ...complete, body: codexSays(line) })).toEqual([
        `A review section says a round has not run: "${line}"`,
      ]);
    }
    // A second round is optional after a clean first one.
    expect(
      missingParts({
        ...complete,
        body: codexSays('Round 1 clean. Round 2 has not run; the first was clean.'),
      }),
    ).toEqual([]);
    // A round not taken is the author's call (1–2 Opus rounds).
    expect(
      missingParts({
        ...complete,
        body: codexSays('- **Round 1** clean. I did not run a second round: the first was clean.'),
      }),
    ).toEqual([]);
    // Findings about pending rows and ops are findings.
    expect(
      missingParts({
        ...complete,
        body: codexSays('- **Round 1** found a pending row left with no op. Fixed.'),
      }),
    ).toEqual([]);
  });

  it('fails a body that says something is still owed', () => {
    // The line REVIEW.md tells an author to write when Codex hit its limit.
    const limit = complete.body.replace(
      /(## After review \(Codex[^\n]*\n\n)[\s\S]*$/,
      '$1Codex round owed: usage limit until 15:00.\n',
    );
    expect(missingParts({ ...complete, body: limit })).toEqual([
      'The body says something is still owed: "Codex round owed: usage limit until 15:00."',
    ]);
    // Owed words in inline code, and a TODO anywhere, are a finding's subject, not owed work.
    expect(
      missingParts({
        ...complete,
        body: `${complete.body}\nA library call is marked as a TODO in its source.\n`,
      }),
    ).toEqual([]);
    expect(
      missingParts({
        ...complete,
        body: `${complete.body}\nRound 2 found a stale \`TODO\` comment. Fixed.\n`,
      }),
    ).toEqual([]);
    expect(
      missingParts({ ...complete, body: `${complete.body}\niOS screenshots still to come.\n` }),
    ).toEqual(['The body says something is still owed: "iOS screenshots still to come."']);
    expect(
      missingParts({
        ...complete,
        body: `${complete.body}\nThe Codex round is owed: usage limit.\n`,
      }),
    ).toHaveLength(1);
    // todo.md and todo/<slug> branches are not owed work.
    expect(
      missingParts({ ...complete, body: `${complete.body}\nThe item leaves todo.md (todo/x).\n` }),
    ).toEqual([]);
  });

  it('ignores the template’s comments', () => {
    const withComment = body(
      `- **x.** y\n\n<!--\n${shot('ios-after.png')}\nTODO: a dark pair\n-->`,
    );
    expect(
      missingParts({ ...complete, body: withComment, files: ['apps/ios/app/index.tsx'] }),
    ).toEqual([
      'iOS UI changed, but "What changes for the user" has no iOS screenshot (a pr-screenshots/<branch>/ios-… image) and no line "No iOS screenshot: <why>."',
    ]);
  });

  it('wants a screenshot or a reason per platform whose UI changed', () => {
    const files = ['apps/ios/src/ui/EditorHost.tsx', 'apps/desktop/renderer/calendar/Editor.tsx'];
    const userOnly = (section: string) => ({ ...complete, body: body(section), files });
    expect(
      missingParts(
        userOnly(
          `- **x.** y\n\n| iOS | Desktop |\n| --- | --- |\n| ${shot('ios-after.png')} | ${shot('desktop-after-dark.png')} |`,
        ),
      ),
    ).toEqual([]);
    expect(
      missingParts(
        userOnly(`- **x.** y\n\n${shot('ios-after.png')}\n\nNo Desktop screenshot: menu bar only.`),
      ),
    ).toEqual([]);
    expect(
      missingParts(
        userOnly(
          `- **x.** y\n\n${shot('desktop-after.png')}\n\nNo iPhone shots: no simulator runtime.`,
        ),
      ),
    ).toEqual([]);
    expect(
      missingParts(userOnly('- **x.** y\n\nNo screenshots: no screen looks different.')),
    ).toEqual([]);
    expect(missingParts(userOnly(`- **x.** y\n\n${shot('ios-after.png')}`))).toEqual([
      'Desktop UI changed, but "What changes for the user" has no Desktop screenshot (a pr-screenshots/<branch>/desktop-… image) and no line "No Desktop screenshot: <why>."',
    ]);
    // An image elsewhere in the body does not count for the user section.
    expect(
      missingParts({
        ...complete,
        body: body('- **x.** y', `\n${shot('ios-after.png')}\n`),
        files: [files[0] ?? ''],
      }),
    ).toHaveLength(1);
  });

  it('wants a decisions record citing the PR, or a reason', () => {
    expect(
      missingParts({
        ...complete,
        decisionsAdded: [['- **Other** (#3330, `todo/discard-confirm-2`)']],
      }),
    ).toEqual([
      'docs/decisions.md gains no line citing #333 or `todo/discard-confirm`; add the record, or say "No decisions entry: <why>." in the body.',
    ]);
    expect(
      missingParts({
        ...complete,
        decisionsAdded: [['- **Discard asks** (2026-11-15, `todo/discard-confirm`)']],
      }),
    ).toEqual([]);
    expect(
      missingParts({
        ...complete,
        body: `${complete.body}\nNo decisions entry: a test fix.\n`,
        decisionsAdded: [],
      }),
    ).toEqual([]);
  });

  it('wants each new decisions record ten lines at most', () => {
    expect(missingParts({ ...complete, decisionsAdded: [record(10)] })).toEqual([]);
    expect(missingParts({ ...complete, decisionsAdded: [record(11)] })).toEqual([
      'The decisions record "Closing an edited editor asks first" is 11 lines; a record is 10 at most (the mechanism goes in the doc it belongs to).',
    ]);
  });
});

describe('addedRecords', () => {
  it('counts whole new records only, run by run', () => {
    expect(
      addedRecords([
        // A new record, a blank line, then the next one.
        ['- **A** (#1) — one', '  two', '', '- **B** (#1) — one'],
        // Lines added under an existing record elsewhere in the file.
        ['  Open: something left.', '  Canvas: a link.'],
      ]),
    ).toEqual([['- **A** (#1) — one', '  two'], ['- **B** (#1) — one']]);
  });
});

describe('touchedPlatforms', () => {
  it('reads the UI folders of each app and the shared tokens, not tests', () => {
    expect(touchedPlatforms(['apps/ios/app/settings/index.tsx'])).toEqual(['iOS']);
    expect(touchedPlatforms(['apps/desktop/renderer/App.tsx', 'apps/ios/src/backend.ts'])).toEqual([
      'Desktop',
    ]);
    expect(touchedPlatforms(['brand/tokens/tokens.json'])).toEqual(['iOS', 'Desktop']);
    expect(
      touchedPlatforms(['apps/desktop/renderer/editor.test.ts', 'packages/core/src/a.ts']),
    ).toEqual([]);
  });
});

describe('completeStatus', () => {
  it('passes a PR that owes nothing', () => {
    expect(completeStatus({ missing: [] })).toEqual({ description: 'Complete', state: 'success' });
  });

  it('passes an unchecked PR and says why', () => {
    expect(completeStatus({ skipped: 'opened by a bot' })).toEqual({
      description: 'Not checked: opened by a bot',
      state: 'success',
    });
  });

  it('fails a PR that owes something and names the first part', () => {
    expect(completeStatus({ missing: ['No Codex round recorded.'] })).toEqual({
      description: 'Owes: No Codex round recorded.',
      state: 'failure',
    });
    expect(
      completeStatus({ missing: ['No Codex round recorded.', 'No "## Tests" section.'] }),
    ).toEqual({ description: 'Owes 2, first: No Codex round recorded.', state: 'failure' });
  });

  it('keeps the description within the 140 characters GitHub stores', () => {
    const { description } = completeStatus({ missing: ['x'.repeat(300)] });
    expect(description).toHaveLength(140);
    expect(description.endsWith('…')).toBe(true);
  });

  it('never cuts a character in half where it shortens a quote from the body', () => {
    // "Owes: " is 6 characters, so the cut after 139 falls inside the emojis.
    for (const pad of [130, 131, 132, 133]) {
      const { description } = completeStatus({ missing: [`${'x'.repeat(pad)}${'📸'.repeat(10)}`] });
      expect(Array.from(description)).toHaveLength(140);
      expect(description).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
    }
  });
});

describe('verdictInputsChanged', () => {
  const read: VerdictInputs = {
    body: 'Done.',
    draft: false,
    head: { sha: 'abc' },
    labels: [{ name: 'ios' }, { name: 'docs' }],
  };

  it('sees no change between two reads of the same PR, labels in any order', () => {
    expect(
      verdictInputsChanged(read, { ...read, labels: [{ name: 'docs' }, { name: 'ios' }] }),
    ).toBe(false);
  });

  it('sees each change that starts a run of its own', () => {
    expect(verdictInputsChanged(read, { ...read, body: 'Done, now with screenshots.' })).toBe(true);
    expect(verdictInputsChanged(read, { ...read, draft: true })).toBe(true);
    expect(verdictInputsChanged(read, { ...read, head: { sha: 'def' } })).toBe(true);
    expect(
      verdictInputsChanged(read, { ...read, labels: [...read.labels, { name: 'skip-pr-check' }] }),
    ).toBe(true);
    expect(verdictInputsChanged(read, { ...read, labels: [{ name: 'ios' }] })).toBe(true);
  });
});

/** A changed file with this diff. */
const changed = (filename: string, patch: string): ChangedFile => ({
  changes: patch.split('\n').length,
  filename,
  patch,
  status: 'modified',
});

/** The changed files the hook check answers for. */
const hookFiles = (files: ReadonlyArray<ChangedFile>) => filesToCheck(HOOK_CHECK, files);

describe('the files the hook check answers for', () => {
  const hook = 'packages/app-state/src/askThread.ts';
  const stateful = { other: [], stateful: [hook] };
  const sorted = (patch: string, filename = hook) => hookFiles([changed(filename, patch)]);

  it.each([
    '+export const useAskThread = () => {',
    '+export function useAskThread() {',
    '+  const request = useRef<number | undefined>(undefined);',
    '+  useEffect(() => {',
    '+  const [current, save] = useSettingsEditor(stored, write);',
    '+  if (searching.current === request.current) {',
    '+    setFailed(false);',
    '+    const answer = await ask(words);',
    '+    void read().then(land);',
    '+    timer = setTimeout(close, 6000);',
    "-    dispatch({ kind: 'drop' });",
  ])('finds state logic in "%s"', (line) => {
    expect(sorted(`@@ -1 +1 @@\n${line}`)).toEqual(stateful);
  });

  it('leaves other code to be explained, and passes over comments and unchanged lines', () => {
    const unchanged = '@@ -1 +1 @@ export const useAskThread = () => {\n   const a = await ask();';
    expect(sorted(`${unchanged}\n+  // await the answer\n+   * \`useEffect(\` runs once.`)).toEqual(
      {
        other: [],
        stateful: [],
      },
    );
    for (const line of [
      '+  <p className="font-bold">Ask your calendar</p>',
      '-        animation.reverse();',
      '+  const [open] = useState(false);',
      "+import { useRef } from 'react';",
    ]) {
      expect(sorted(`${unchanged}\n${line}`)).toEqual({ other: [hook], stateful: [] });
    }
  });

  it('reads the React code of both apps and the shared hooks, tests aside', () => {
    const patch = '+  await save();';
    const files = [
      hook,
      'apps/desktop/renderer/App.tsx',
      'apps/ios/app/index.tsx',
      'apps/ios/src/backend.ts',
    ];
    expect(hookFiles(files.map((file) => changed(file, patch)))).toEqual({
      other: [],
      stateful: files,
    });
    for (const file of [
      'packages/app-state/src/askThread.test.ts',
      'packages/sync/src/engine.ts',
      'apps/desktop/main.ts',
      'apps/desktop/e2e/ask.e2e.ts',
      'apps/ios/src/bridge.d.ts',
      'apps/ios/app/notes.md',
    ]) {
      expect(sorted(patch, file)).toEqual({ other: [], stateful: [] });
    }
  });

  it('takes a text worded anew for words, not a changed kind or a moved line', () => {
    const other = { other: [hook], stateful: [] };
    expect(sorted("-  setError('It failed.');\n+  setError('It didn\u2019t work.');")).toEqual(
      other,
    );
    expect(sorted('-  setError("It failed.");\n+  setError(\'Try again later.\');')).toEqual(other);
    expect(sorted("-  dispatch({ kind: 'drop' });\n+  dispatch({ kind: 'undo' });")).toEqual(
      stateful,
    );
    expect(sorted("-  setError('It failed.');\n+  setNote('It failed again.');")).toEqual(stateful);
    expect(sorted("-  setError('It failed.');\n   close();\n+  setError('It failed.');")).toEqual(
      stateful,
    );
    expect(sorted("+  setError('It failed.');")).toEqual(stateful);
    // Wrapped onto lines of its own by the formatter.
    expect(
      sorted(
        '-  <Button onPress={() => setOpen(true)} title="Open it" />\n+  <Button\n+    onPress={() => setOpen(true)}\n+    title="Open the calendar settings"\n+  />',
      ),
    ).toEqual(other);
  });

  it('reads a duration as code and a comment beside code as none', () => {
    expect(sorted("-  await wait('5 seconds');\n+  await wait('50 seconds');")).toEqual(stateful);
    expect(
      sorted('-  const at = useRef(0); // owner\n+  const at = useRef(0); // who asked'),
    ).toEqual({ other: [], stateful: [] });
  });

  it('sees state logic beside a text worded anew', () => {
    const reworded = "-  setError('It failed.');\n+  setError('Try again later.');\n   close();\n";
    for (const more of [
      "+  if (offline) {\n+    setError('You are offline now.');\n+  }",
      "-  if (offline) {\n-    setError('You are offline now.');\n-  }",
    ]) {
      expect(sorted(`${reworded}${more}`)).toEqual(stateful);
    }
    expect(
      sorted("-  setError('It failed.');\n   await close();\n+  setError('Try again later.');"),
    ).toEqual(stateful);
  });

  it('counts a diff GitHub left out and a file moved as it was, not one removed', () => {
    expect(hookFiles([{ changes: 4000, filename: hook, status: 'modified' }])).toEqual(stateful);
    for (const moved of [
      { changes: 0, filename: hook, status: 'renamed' },
      { ...changed(hook, '-// Then.\n+// Now.'), status: 'renamed' },
    ]) {
      expect(hookFiles([moved])).toEqual({ other: [hook], stateful: [] });
    }
    expect(hookFiles([{ ...changed(hook, '-  await save();'), status: 'removed' }])).toEqual({
      other: [],
      stateful: [],
    });
  });
});

/** What a check says of a body with this section, for a PR that changed these files of its code. */
const missingFor = (
  check: CodeCheck,
  section: string,
  files: Partial<OwedCheck['files']>,
  changedSince: OwedCheck['changedSince'] = [],
) =>
  missingParts({
    ...complete,
    body: complete.body.replace('## After review (Claude', `${section}\n\n## After review (Claude`),
    checks: [{ changedSince, check, files: { other: [], stateful: [], ...files } }],
  });

/** The same for the hook check. */
const missing = (
  section: string,
  files: Partial<OwedCheck['files']>,
  changedSince: OwedCheck['changedSince'] = [],
) => missingFor(HOOK_CHECK, section, files, changedSince);

/** What it says of changed state logic that no Checked line names. */
const unchecked = (...files: ReadonlyArray<string>) => [
  `State logic changed: "## Hook check" needs a **Checked** line naming ${files.join(', ')} (.agents/skills/verify-hook/SKILL.md).`,
];

/** What it says of other React files the section passes over. */
const silent = (...files: ReadonlyArray<string>) => [
  `React code changed: "## Hook check" needs a **Checked** line, or "**Not checked** \`file\`: <why>", naming ${files.join(', ')}.`,
];

describe('the hook check', () => {
  const file = 'packages/app-state/src/askThread.ts';
  const screen = 'apps/ios/src/ui/AskScreen.tsx';
  const at = '**Checked at** `b89274da`';
  const reviews = '**Against the reviews:** they found nothing more in this hook.';
  const against = `${at}\n\n${reviews}`;
  const checkedLine = '- **Checked** `useAskThread` (`askThread.ts`): holds at bounds.';

  it('wants each file with changed state logic on a Checked line', () => {
    const both = { stateful: [file, screen] };
    expect(missing('', both)).toEqual(unchecked(file, screen));
    expect(missing(`## Hook check\n\n${checkedLine}\n\n${against}`, both)).toEqual(
      unchecked(screen),
    );
    expect(
      missing(
        `## Hook check\n\n- **Checked** \`askThread.ts\`, \`AskScreen.tsx\`: both.\n\n${against}`,
        both,
      ),
    ).toEqual([]);
  });

  it('takes no reason instead of a check where state logic changed', () => {
    expect(
      missing('## Hook check\n\n- **Not checked** `askThread.ts`: a small change.', {
        stateful: [file],
      }),
    ).toEqual(unchecked(file));
  });

  it('wants every other React file checked or explained', () => {
    const other = { other: [screen] };
    expect(missing('', other)).toEqual(silent(screen));
    expect(missing('## Hook check\n\n- **Not checked** `AskScreen.tsx`:', other)).toEqual(
      silent(screen),
    );
    expect(missing('## Hook check\n\nThe rest is copy.', other)).toEqual(silent(screen));
    expect(
      missing('## Hook check\n\n- **Not checked** `AskScreen.tsx`: only its words change.', other),
    ).toEqual([]);
    expect(
      missing(`## Hook check\n\n- **Checked** \`AskScreen.tsx\`: holds.\n\n${against}`, other),
    ).toEqual([]);
  });

  it('wants the path where two files share a name', () => {
    const mac = 'apps/desktop/renderer/calendar/panel/useViewSwitch.ts';
    const phone = 'apps/ios/src/ui/assistant/useViewSwitch.ts';
    const both = { stateful: [mac, phone] };
    expect(
      missing(`## Hook check\n\n- **Checked** \`useViewSwitch.ts\`: holds.\n\n${against}`, both),
    ).toEqual(unchecked(mac, phone));
    expect(
      missing(
        `## Hook check\n\n- **Checked** \`${mac}\`: holds.\n- **Checked** \`${phone}\`: holds.\n\n${against}`,
        both,
      ),
    ).toEqual([]);
  });

  it('wants the check held against the reviews', () => {
    expect(missing(`## Hook check\n\n${checkedLine}\n\n${at}`, { stateful: [file] })).toEqual([
      '"## Hook check" ends with "**Against the reviews:**": what the rounds found in checked code that the check missed, or nothing.',
    ]);
  });

  it('wants the commit it ran on, with the checked code as it is now', () => {
    const hooks = { stateful: [file] };
    const section = `## Hook check\n\n${checkedLine}\n\n${against}`;
    const unnamed = [
      '"## Hook check" needs "**Checked at** `<commit>`": the pushed commit whose code the check last ran on.',
    ];
    expect(missing(section, hooks)).toEqual([]);
    expect(missing(`## Hook check\n\n${checkedLine}\n\n${reviews}`, hooks)).toEqual(unnamed);
    expect(missing(section.replace('b89274da', 'the last one'), hooks)).toEqual(unnamed);
    expect(missing(section, hooks, 'no commit')).toEqual([
      '"## Hook check" says it was checked at b89274da, which is no commit on GitHub: name the pushed one with that code.',
    ]);
    expect(missing(section, hooks, [file])).toEqual([
      `Checked code changed after b89274da: run the hook check again on ${file} and name the new commit.`,
    ]);
  });

  it('wants no commit where nothing was checked', () => {
    expect(
      missing('## Hook check\n\n- **Not checked** `AskScreen.tsx`: only its words change.', {
        other: [screen],
      }),
    ).toEqual([]);
  });

  it('reads the commit and the checked files, not the explained ones', () => {
    const hooks = { other: [screen], stateful: [file] };
    const section = `## Hook check\n\n${checkedLine}\n- **Not checked** \`AskScreen.tsx\`: words.`;
    expect(checkedCode(HOOK_CHECK, `${section}\n\n${against}`, hooks)).toEqual({
      commit: 'b89274da',
      files: [file],
    });
    expect(checkedCode(HOOK_CHECK, section, hooks)).toBeUndefined();
    expect(checkedCode(HOOK_CHECK, `<!--\n${section}\n\n${against}\n-->`, hooks)).toBeUndefined();
  });
});

describe('the files the protocol check answers for', () => {
  const engine = 'packages/sync/src/engine.ts';
  const sorted = (patch: string, filename = engine) =>
    filesToCheck(PROTOCOL_CHECK, [changed(filename, `@@ -1 +1 @@\n${patch}`)]);

  it.each([
    '+    yield* ops.remove(op.id);',
    '-  (effect) => gate.withPermits(1)(effect),',
    '-    engine.exclusive(applyChunk(chunk)),',
    '-    whileQueueHeld(save),',
    '-    oneAtATime(save),',
    '-    Effect.asVoid(client.move(task)),',
    '+    Effect.ignore,',
    '-    withPendingVisibilityLock(calendarId, save),',
    '-    lockFor(accountId),',
    '-      taskOrderGate(op, waiting),',
    '+  Effect.orElseSucceed(() => []),',
    '+  Effect.matchEffect({',
    '+  Effect.suspend(() => drain),',
    '+  Effect.addFinalizer(() => stop),',
    '+      sql`UPDATE ${sql(table)} SET state = 1`',
    '+    const answer = await fetch(url);',
    "+  Effect.retry(Schedule.spaced('5 seconds')),",
    '+  Effect.catchTag("HttpError", () => Effect.void),',
    '+    const held = Ref.make(false);',
    '-    sql.withTransaction(',
    '+      UPDATE pending_ops SET state = 1 WHERE id = ${id}',
    '+  const due = Date.now() > at;',
    "-  server.once('close', finish);",
    '-    child.kill();',
    '+  controller.abort();',
    '+  return new Promise((resolve) => {',
    '+    renameSync(draft, path);',
    '-    socket.destroy();',
    '-    server.close(finish);',
    '+    server.listen(0);',
    '-  store.subscribe(follow);',
    '+    unsubscribe();',
    '-    app.quit();',
    '+    process.exit(1);',
    '+  const child = spawn(path, args);',
    '+    setImmediate(drain);',
    '-    request.cancel();',
    '+    appendFileSync(path, line);',
    '+  const file = createWriteStream(path);',
    '+  symlinkSync(from, to);',
    '-  ipcMain.removeHandler(channel);',
    '-  child.off(event, heard);',
    '-  emitter.removeListener(event, heard);',
    '+    rmSync(path);',
    '+    unlinkSync(path);',
    '+    writeFileSync(path, text);',
    '+    session.end();',
    '+  return Effect.callback((resume) => {',
  ])('finds the order of events in "%s"', (line) => {
    expect(sorted(line)).toEqual({ other: [], stateful: [engine] });
  });

  it('leaves other code to be explained, and passes over comments', () => {
    expect(sorted('+  readonly color: string;')).toEqual({ other: [engine], stateful: [] });
    expect(sorted("+import { Effect, Ref } from 'effect';")).toEqual({
      other: [engine],
      stateful: [],
    });
    for (const type of ['+  Deferred.Deferred<void>,', '-  held: Ref.Ref<boolean>;']) {
      expect(sorted(type)).toEqual({ other: [engine], stateful: [] });
    }
    expect(sorted('+  // yield* waits for the lock')).toEqual({ other: [], stateful: [] });
  });

  it('counts a changed text in a step, which may be what the queue looks for', () => {
    const [before, after] = ['waiting for copy', 'failed to copy'].map(
      (error) => `yield* sql\`UPDATE pending_ops SET last_error = '${error}'\``,
    );
    expect(sorted(`-${String(before)}\n+${String(after)}`)).toEqual({
      other: [],
      stateful: [engine],
    });
  });

  it('lets changed wording pass with a reason outside sync', () => {
    const [before, after] = ['It failed.', 'Try again.'].map(
      (words) => `yield* Effect.fail(new Refused({ reason: '${words}' }));`,
    );
    const reworded = `-${String(before)}\n+${String(after)}`;
    const gateway = 'packages/agent/src/gateway.ts';
    expect(sorted(reworded)).toEqual({ other: [], stateful: [engine] });
    expect(sorted(reworded, gateway)).toEqual({ other: [gateway], stateful: [] });
  });

  it("counts the administrator's shell script as code, not as wording", () => {
    const link = 'apps/desktop/electron/agent/commandLink.ts';
    const [before, after] = [`'/bin/rm -f "$link"',`, `'/bin/rm -rf "$dir"',`];
    expect(sorted(`-${before}\n+${after}`, link)).toEqual({ other: [], stateful: [link] });
    expect(codeChanged(PROTOCOL_CHECK, link, before, after)).toBe(true);
    const signIn = 'apps/desktop/electron/auth/loopbackFlow.ts';
    expect(
      codeChanged(
        PROTOCOL_CHECK,
        signIn,
        "prompt: 'consent select_account',",
        "prompt: 'consent',",
      ),
    ).toBe(true);
  });

  it('answers for the services outside React, not for tests, fakes or other packages', () => {
    const step = '+    yield* save(row);';
    for (const file of [
      'packages/db/src/pendingOpRepo.ts',
      'packages/google/src/oauth/tokenManager.ts',
      'packages/agent/src/gateway.ts',
      'packages/ai/src/parakeetStore.ts',
      'apps/desktop/electron/auth/loopbackFlow.ts',
    ]) {
      expect(sorted(step, file)).toEqual({ other: [], stateful: [file] });
    }
    for (const file of [
      'packages/sync/src/engine.test.ts',
      'packages/sync/src/testing/fakeGoogle.ts',
      'packages/sync/src/live/support.ts',
      'packages/core/src/types.ts',
      'packages/app-state/src/askThread.ts',
      'packages/agent/src/testing/harness.ts',
      'packages/ai/src/searchDates.ts',
      'apps/desktop/electron/microphoneFixture.ts',
      'apps/desktop/renderer/App.tsx',
      'apps/desktop/scripts/dev.ts',
    ]) {
      expect(sorted(step, file)).toEqual({ other: [], stateful: [] });
    }
  });
});

describe('the protocol check', () => {
  const engine = 'packages/sync/src/engine.ts';
  const rows = 'packages/db/src/rows.ts';
  const files = { other: [rows], stateful: [engine] };
  const gaps = '**Not covered:** a second device.';
  const section = `## Protocol check

- **Checked** \`engine.ts\`: a lost reply keeps the change.
- **Not checked** \`rows.ts\`: it only maps a new column.

${gaps}

**Checked at** \`b89274da\`

**Against the reviews:** they found nothing more.`;
  const missingProtocol = (text: string, since: OwedCheck['changedSince'] = []) =>
    missingFor(PROTOCOL_CHECK, text, files, since);

  it('wants every changed sync file named, one that orders events as checked', () => {
    expect(missingProtocol(section)).toEqual([]);
    expect(missingProtocol('')).toEqual([
      `The order of events changed: "## Protocol check" needs a **Checked** line naming ${engine} (.agents/skills/verify-protocol/SKILL.md).`,
      `Code outside React changed: "## Protocol check" needs a **Checked** line, or "**Not checked** \`file\`: <why>", naming ${rows}.`,
    ]);
  });

  it('wants what the model leaves out', () => {
    const owed = [
      '"## Protocol check" needs "**Not covered:**": the steps and states the model leaves out.',
    ];
    expect(missingProtocol(section.replace(gaps, ''))).toEqual(owed);
    for (const empty of ['**Not covered:**', '**Not covered**:']) {
      expect(missingProtocol(section.replace(gaps, empty))).toEqual(owed);
    }
    expect(missingProtocol(section.replace(gaps, '**Not covered**: a second device.'))).toEqual([]);
    expect(
      missingProtocol(section.replace(gaps, '**Not covered:**\n\n- a second device.')),
    ).toEqual([]);
    expect(
      missingProtocol(section.replace(gaps, '**Not covered:** **Two devices** at once.')),
    ).toEqual([]);
  });

  it('wants a new check when checked code changed after it', () => {
    expect(missingProtocol(section, [engine])).toEqual([
      `Checked code changed after b89274da: run the protocol check again on ${engine} and name the new commit.`,
    ]);
  });

  it('is no stand-in for the hook check', () => {
    const hook = 'packages/app-state/src/askThread.ts';
    expect(missing(section, { stateful: [hook] })).toEqual(unchecked(hook));
  });
});

describe('codeChanged', () => {
  const hookFile = 'packages/app-state/src/askThread.ts';
  const syncFile = 'packages/db/src/pendingOpRepo.ts';
  const code = "// Lands once.\nif (busy) {\n  setError('It failed.');\n}\n";

  it('passes over comments, wording and line breaks', () => {
    for (const same of [
      code.replace('// Lands once.', '/**\n * Lands\n * twice.\n */'),
      code.replace('It failed.', 'Try again later.'),
      code.replace("setError('It failed.')", "setError(\n    'It failed.'\n  )"),
    ]) {
      expect(codeChanged(HOOK_CHECK, hookFile, code, same)).toBe(false);
    }
  });

  it('sees a changed duration, which is no wording', () => {
    const waits = "Effect.timeout('5 seconds');";
    expect(codeChanged(HOOK_CHECK, hookFile, waits, waits.replace('5', '50'))).toBe(true);
  });

  it('passes over a comment beside code or in JSX, not a `//` inside a string', () => {
    const line = 'const request = useRef(0);';
    expect(codeChanged(HOOK_CHECK, hookFile, `${line} // owner`, `${line} // who asked`)).toBe(
      false,
    );
    expect(codeChanged(HOOK_CHECK, hookFile, line, `${line} /* it's "owned" */`)).toBe(false);
    expect(codeChanged(HOOK_CHECK, hookFile, '<List />', '{/* Then. */}\n<List />')).toBe(false);
    expect(
      codeChanged(HOOK_CHECK, hookFile, "open('https://a.test');", "open('https://b.test');"),
    ).toBe(true);
    expect(codeChanged(HOOK_CHECK, hookFile, "join('//a');", "join('//b');")).toBe(true);
  });

  it('counts wording for the protocol check, as the queue finds changes by their error text', () => {
    const query = "AND last_error LIKE 'waiting for %'";
    const narrower = query.replace('for', 'for task');
    expect(codeChanged(PROTOCOL_CHECK, syncFile, query, narrower)).toBe(true);
    expect(
      codeChanged(PROTOCOL_CHECK, syncFile, query, query.replace('waiting for', 'waitingfor')),
    ).toBe(true);
    expect(codeChanged(PROTOCOL_CHECK, syncFile, 'save(row);', 'save(\n  row\n);')).toBe(false);
    expect(
      codeChanged(PROTOCOL_CHECK, syncFile, code, code.replace('// Lands once.', '// Once.')),
    ).toBe(false);
  });

  it('passes over wording outside sync, as the hook check does', () => {
    const gateway = 'packages/agent/src/gateway.ts';
    expect(
      codeChanged(PROTOCOL_CHECK, gateway, code, code.replace('It failed.', 'Try again.')),
    ).toBe(false);
    expect(codeChanged(PROTOCOL_CHECK, gateway, code, code.replace('busy', '!busy'))).toBe(true);
  });

  it('sees a changed condition and a line that moved', () => {
    expect(codeChanged(HOOK_CHECK, hookFile, code, code.replace('busy', '!busy'))).toBe(true);
    expect(codeChanged(HOOK_CHECK, hookFile, 'a();\nb();', 'b();\na();')).toBe(true);
  });
});
