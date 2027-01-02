/**
 * What a pull request must hold before it is ready to merge
 * (.agents/skills/ship-pr/SKILL.md): Nik merges a green PR that looks done,
 * so whatever is still owed has to show as a failing check, not as a note
 * in the body. That covers the body's shape too (a short opening, the
 * steps to try it, the findings left unfixed after the decisions, the
 * tests folded away): it is what Nik reads. `check-pr-complete.ts` runs
 * this on GitHub's copy of a PR.
 */

export interface PullRequest {
  readonly body: string;
  /** The head branch, e.g. `todo/discard-confirm`: a record may cite it instead of the number. */
  readonly branch: string;
  /** The hook check and the protocol check, each with the changed files it answers for. */
  readonly checks: ReadonlyArray<OwedCheck>;
  /** The lines the PR adds to `docs/decisions.md`, one run per stretch of consecutive added lines. */
  readonly decisionsAdded: ReadonlyArray<ReadonlyArray<string>>;
  /** Every path the PR touches. */
  readonly files: ReadonlyArray<string>;
  readonly number: number;
}

type Platform = 'Desktop' | 'iOS';

const USER_SECTION = 'What changes for the user';

/** The section of real review findings left unfixed, for Nik to decide on: it comes right after the decisions. */
const NOT_FIXED_SECTION = 'Not fixed, your call';
const NOT_FIXED_HEADING = /^Not fixed\b/i;
const DECISIONS_HEADING = /^Decisions\b/i;

/** The section of steps to try the change by hand. */
const TRY_HEADING = /^Try it\b/i;

/** The most words the opening may take: one short sentence. */
const OPENING_WORDS = 25;

/** Files whose change a user can see, per platform; tests excluded. */
const UI_FILES: ReadonlyArray<readonly [Platform, RegExp]> = [
  ['iOS', /^apps\/ios\/(?:app|src\/ui)\//],
  ['iOS', /^brand\/tokens\//],
  ['Desktop', /^apps\/desktop\/renderer\//],
  ['Desktop', /^brand\/tokens\//],
];
const TEST_FILE = /\.test\.tsx?$/;

/** How a review section names each stage's reviewer. */
const REVIEWERS = {
  Claude: /\b(?:Claude|Opus)\b/,
  Codex: /\b(?:Codex|gpt-6)/i,
} as const;

/** Words that mean the PR still owes something (inline code aside; a `TODO` is too often a finding's subject). */
const OWED = /\b(?:[Oo]wed|[Ss]till to come)\b|\bTBD\b/;

/**
 * The part of a review line that says whose round it is: a leading bold
 * span ("**Codex (gpt-6-astra, xhigh), round 1.**") or the text before the
 * first colon ("- Codex round 2: …").
 */
const roundHead = (line: string): string => {
  const rest = line.replace(/^\s*-\s+/, '');
  return /^\*\*(.+?)\*\*/.exec(rest)?.[1] ?? rest.split(':')[0] ?? '';
};

/** A round's lead names its reviewer first; "The Opus round is pending." is no round. */
const leadsRound = (head: string): boolean =>
  /^(?:Claude|Opus|Codex|gpt-6)/i.test(head) && /\bround\b/i.test(head);

/** Text of `.github/pull_request_template.md` that a finished body has replaced. */
export const PLACEHOLDERS = [
  'One short sentence in plain words on what this PR does.',
  'by the model that judged',
  'What goes wrong, as the user meets it',
  'what has to happen first, and how rare that is',
  'what the user sees or loses, and whether it repairs itself',
  'what it would take, and why that is not worth it here',
  'The change as the user meets it',
  'how to get this branch running',
  'One step per line, in the words on the screen',
  'what tells you it works',
  'how to get it on the iPhone',
  'The steps on the iPhone, written the same way',
  'The decision.** Why. Rejected: the alternative',
  'what this PR leaves open',
  '**Checked at** `<commit>`',
  'One line on what ran and that it is green',
  'the new and changed tests, and what each proves',
  'specs added or changed; what ran locally',
  'flows added or changed; what ran locally',
  '**Round 1** found …',
  'what went wrong and for whom. What the fix does.',
  'what goes wrong. It is listed under "Not fixed, your call".',
  'what the reviewer said, and why it does not hold',
  'what always holds, in words',
  'why nothing in it depends on the order of events',
  'what the model leaves out',
  'what always holds, in words, and what it assumes',
  'the steps and states the model leaves out',
  'what the review rounds found in this code that the check missed, or nothing',
] as const;

/** A review section's heading: one per reviewer ("After review (Codex, …)"), or one for both ("After review", "Reviews"). */
const REVIEW_HEADING = /^(?:After review|Reviews?)\b/i;

const withoutComments = (text: string): string => text.replaceAll(/<!--[\s\S]*?-->/g, '');

/**
 * A fenced block shows an example (a body's form, a command): no heading
 * or finding is read out of it. As Markdown has it: the fence may be
 * indented with a list item, and it ends at a bare fence at least as long
 * as the one that opened it, so an example inside a longer fence stays
 * inside, and so does a line that opens a fence with a language.
 */
const withoutFences = (text: string): string =>
  text.replaceAll(/^[ \t]*(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?^[ \t]*\1(?:`*|~*)[ \t]*$/gm, '');

interface Section {
  readonly heading: string;
  readonly text: string;
}

/** The `## ` sections in order: heading, then the text up to the next one. */
const sections = (body: string): ReadonlyArray<Section> =>
  body
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const newline = part.indexOf('\n');
      return newline === -1
        ? { heading: part.trim(), text: '' }
        : { heading: part.slice(0, newline).trim(), text: part.slice(newline + 1) };
    });

/** The platforms whose UI files the PR touches. */
export const touchedPlatforms = (files: ReadonlyArray<string>): ReadonlyArray<Platform> => {
  const platforms = new Set<Platform>();
  for (const file of files) {
    if (TEST_FILE.test(file)) {
      continue;
    }
    for (const [platform, pattern] of UI_FILES) {
      if (pattern.test(file)) {
        platforms.add(platform);
      }
    }
  }
  return (['iOS', 'Desktop'] as const).filter((platform) => platforms.has(platform));
};

/** The words a "No … screenshot" line may name a platform by. */
const PLATFORM_NAMES: Readonly<Record<Platform, string>> = {
  Desktop: 'Desktop|Mac',
  iOS: 'iOS|iPhone',
};

/** A platform is shown by an image of its own or explained by a line that says why not. */
const shows = (section: string, platform: Platform): boolean => {
  const prefix = platform === 'iOS' ? 'ios' : 'desktop';
  return (
    new RegExp(String.raw`pr-screenshots/[^/\s"')]+/${prefix}-`, 'i').test(section) ||
    // "No iOS screenshot: …", "No iPhone shots: …", or "No screenshots: …" for every platform.
    new RegExp(String.raw`\bNo (?:(?:${PLATFORM_NAMES[platform]}) )?(?:screen)?shots?\b`, 'i').test(
      section,
    ) ||
    /\bNothing visible\b/i.test(section)
  );
};

const screenshotGaps = (pr: PullRequest, userSection: string): ReadonlyArray<string> =>
  touchedPlatforms(pr.files)
    .filter((platform) => !shows(userSection, platform))
    .map(
      (platform) =>
        `${platform} UI changed, but "${USER_SECTION}" has no ${platform} screenshot (a pr-screenshots/<branch>/${platform === 'iOS' ? 'ios' : 'desktop'}-… image) and no line "No ${platform} screenshot: <why>."`,
    );

/** The most lines a decisions record may take (AGENTS.md → Workflow). */
const RECORD_LINES = 10;

/**
 * The records the PR adds whole: a `- **` line and the indented lines
 * under it, within one run of added lines. Lines added to an existing
 * record are not a record of their own.
 */
export const addedRecords = (
  runs: ReadonlyArray<ReadonlyArray<string>>,
): ReadonlyArray<ReadonlyArray<string>> =>
  runs.flatMap((run) => {
    const records: Array<Array<string>> = [];
    let current: Array<string> | undefined;
    for (const line of run) {
      if (line.startsWith('- **')) {
        current = [line];
        records.push(current);
      } else if (current !== undefined && /^\s+\S/.test(line)) {
        current.push(line);
      } else {
        current = undefined;
      }
    }
    return records;
  });

/** A record cites its PR by number or by branch (`todo/<slug>`), as the log has done both. */
const decisionsGaps = (pr: PullRequest, body: string): ReadonlyArray<string> => {
  const number = new RegExp(String.raw`#${String(pr.number)}(?!\d)`);
  const cites = (line: string) => number.test(line) || line.includes(`\`${pr.branch}\``);
  const cited = pr.decisionsAdded.flat().some(cites) || /\bNo decisions entry\b/i.test(body);
  return [
    ...(cited
      ? []
      : [
          `docs/decisions.md gains no line citing #${String(pr.number)} or \`${pr.branch}\`; add the record, or say "No decisions entry: <why>." in the body.`,
        ]),
    ...addedRecords(pr.decisionsAdded)
      .filter((record) => record.length > RECORD_LINES)
      .map(
        (record) =>
          `The decisions record "${/^- \*\*(.+?)\*\*/.exec(record[0] ?? '')?.[1] ?? ''}" is ${String(record.length)} lines; a record is ${String(RECORD_LINES)} at most (the mechanism goes in the doc it belongs to).`,
      ),
  ];
};

/**
 * A round marked pending ("- **Round 1** pending: usage limit", "The Opus
 * round is pending."). Only right after a round: findings here talk about
 * pending rows and ops.
 */
const NOT_RUN = /\bround(?: \d+)?\**:?\s+(?:is\s+)?pending\b/i;

/**
 * A section's text that records a round: a round named ("**Round 1** found
 * …", "Round 2 has not run; the first was clean", a second round being
 * optional), a finding listed ("- **…**", "1. **…**") or an outcome ("No
 * findings."). "Codex has not run yet." records none.
 */
const RECORDS_ROUND = /\bround\b|^\s*(?:-|\d+\.)\s+\*\*|\b(?:no findings|clean|found)\b/im;

/** Text still to be written: the template's placeholders, an empty or not-run review section, a line saying something is owed. */
const unfinished = (body: string, parts: ReadonlyArray<Section>): ReadonlyArray<string> => {
  const owed = body.split('\n').find((line) => OWED.test(line.replaceAll(/`[^`]*`/g, '')));
  const reviews = parts.filter(({ heading }) => REVIEW_HEADING.test(heading));
  // The heading too: "## After review (Codex round pending)".
  const notRun = reviews
    .flatMap(({ heading, text }) => [heading, ...text.split('\n')])
    .find((line) => NOT_RUN.test(line.replaceAll(/`[^`]*`/g, '')));
  return [
    ...PLACEHOLDERS.filter((text) => body.includes(text)).map(
      (text) => `The body still holds the template's "${text}".`,
    ),
    ...reviews
      .filter(({ text }) => text.trim() === '')
      .map(({ heading }) => `"## ${heading}" is empty: say what each round found.`),
    ...(owed === undefined ? [] : [`The body says something is still owed: "${owed.trim()}"`]),
    ...(notRun === undefined
      ? []
      : [`A review section says a round has not run: "${notRun.trim()}"`]),
  ];
};

/** The opening: there, and one short sentence. */
const openingGaps = (body: string): ReadonlyArray<string> => {
  const words = (body.split(/^## /m)[0] ?? '').split(/\s+/).filter((word) => word !== '').length;
  return words === 0
    ? [`The body opens with a line on what the PR does, before "## ${USER_SECTION}".`]
    : words > OPENING_WORDS
      ? [
          `The opening is one short sentence in plain words, ${String(OPENING_WORDS)} words at most; it has ${String(words)}.`,
        ]
      : [];
};

/** The user section: there, first, and with something in it. */
const userSectionGaps = (parts: ReadonlyArray<Section>): ReadonlyArray<string> => {
  const user = parts.find(({ heading }) => heading === USER_SECTION);
  if (user === undefined) {
    return [`No "## ${USER_SECTION}" section.`];
  }
  return [
    ...(parts[0] === user ? [] : [`"## ${USER_SECTION}" is the first section.`]),
    ...(user.text.trim() === ''
      ? [`"## ${USER_SECTION}" is empty: a change with nothing visible says so in one line.`]
      : []),
  ];
};

/** The steps to try the change by hand, or a line on why there are none. */
const tryItGaps = (parts: ReadonlyArray<Section>): ReadonlyArray<string> =>
  parts.some(({ heading, text }) => TRY_HEADING.test(heading) && text.trim() !== '')
    ? []
    : [
        'No "## Try it" section with the steps to try the change by hand; a change with none says "Nothing to try: <why>."',
      ];

/** A Tests section that starts folded under a `<summary>` and ends folded. */
const COLLAPSED = /^<details>\s*<summary>([\s\S]*?)<\/summary>[\s\S]*<\/details>$/i;

/** Whether the `<details>` that opens the text closes only at its end: two blocks would leave what is between them open. */
const oneBlock = (text: string): boolean => {
  // A tag named in inline code ("an unmatched `<details>`") is no tag.
  const tags = Array.from(text.replaceAll(/`[^`\n]*`/g, '').matchAll(/<(\/?)details\b[^>]*>/gi));
  let depth = 0;
  for (const [index, tag] of tags.entries()) {
    depth += tag[1] === '/' ? -1 : 1;
    if (depth <= 0 && index < tags.length - 1) {
      return false;
    }
  }
  return depth === 0;
};

/** One folded block and nothing else, under a summary that says something (inline tags aside). */
const collapsed = (text: string): boolean => {
  const summary = COLLAPSED.exec(text.trim())?.[1];
  return (
    summary !== undefined && summary.replaceAll(/<[^>]*>/g, '').trim() !== '' && oneBlock(text)
  );
};

const testsGaps = (parts: ReadonlyArray<Section>): ReadonlyArray<string> =>
  parts.some(({ heading, text }) => heading === 'Tests' && !collapsed(text))
    ? [
        '"## Tests" is collapsed: all of it goes in <details>…</details>, under a one-line <summary> on what ran.',
      ]
    : [];

/** A check of changed code against a model, which a PR's body reports in a section of its own. */
export interface CodeCheck {
  /** How a sentence names the changed code. */
  readonly code: string;
  /** Where that code lives. */
  readonly directories: RegExp;
  /**
   * Where changed wording alone owes the check; nowhere when left out. Once
   * a check with such files has run, changed wording in any file ages it: a
   * text can be a query, a script or a policy.
   */
  readonly exactWording?: RegExp;
  readonly heading: RegExp;
  /** How a sentence names the changed lines that no reason exempts. */
  readonly logic: string;
  readonly name: string;
  /** What those lines look like. */
  readonly patterns: ReadonlyArray<RegExp>;
  readonly section: string;
  readonly skill: string;
  /** Nik's waiver of this check alone, for one mechanical edit across many files. */
  readonly skipLabel: string;
  /** Whether the section must say what its model leaves out. */
  readonly wantsGaps: boolean;
}

const NOT_APP_CODE = /\.(?:test|e2e|live)\.tsx?$|\/(?:e2e|live|testing)\/|Fixture\.ts$|\.d\.ts$/;

/** Whether changed wording alone owes the check in this file. */
const isExact = (check: CodeCheck, file: string): boolean =>
  check.exactWording?.test(file) ?? false;

const answersFor = (check: CodeCheck, file: string): boolean =>
  /\.tsx?$/.test(file) && check.directories.test(file) && !NOT_APP_CODE.test(file);

/**
 * What makes the order of events matter: a hook, a setter, a ref, a
 * promise or a timer. A changed condition or reducer case looks like any
 * other line (#514 and #518 were bugs of that kind), so a file without
 * one of these still owes a line on why it was not checked.
 */
const STATE_LOGIC: ReadonlyArray<RegExp> = [
  // A hook defined or called, bar those that hold no order of their own.
  /\buse(?!(?:Callback|Context|Id|Memo|State)\b)[A-Z]\w*\s*(?:=|[<(])/,
  /\bset[A-Z]\w*\(/,
  /\.current\b/,
  /\bawait\b/,
  /\.(?:then|catch|finally)\(/,
  /\b(?:clearInterval|clearTimeout|cancelAnimationFrame|queueMicrotask|requestAnimationFrame)\(/,
  /\bdispatch\(/,
];

/** The same outside React: a step of an Effect, what starts, waits for or repeats one, and a write to the database. */
const ORDER_LOGIC: ReadonlyArray<RegExp> = [
  /\byield\*/,
  /\bawait\b/,
  /\.(?:then|catch|finally)\(/,
  /\b(?:clearInterval|clearTimeout|queueMicrotask|setImmediate|setInterval|setTimeout)\(/,
  // Node: most of what listens, starts or stops a process, a socket or a request, and writes a file.
  /\.(?:abort|cancel|close|destroy|end|exit|handle|kill|listen|off|on|once|quit|relaunch|remove\w*Listeners?|removeHandler|subscribe)\(/,
  /\b(?:createWriteStream|execFile|fork|spawn|unsubscribe)\(/,
  /\bnew Promise\b/,
  /\/bin\/(?:chmod|chown|cp|ln|mkdir|mv|rm)\b/,
  /\b(?:appendFile|copyFile|rename|rm|symlink|unlink|writeFile)(?:Sync)?\(/,
  /\bEffect\.(?:acquire|addFinalizer|all\b|andThen|asVoid|callback|cached|catch|ensuring|flatMap|forEach|fork|forever|ignore|interrupt|match\w*Effect|on|orElse|promise|race|repeat|retry|run|scoped|sleep|suspend|tap|timeout|tryPromise|uninterruptible|zip)/,
  /\b(?:Clock|Deferred|Fiber|FiberMap|FiberSet|Latch|PubSub|Queue|Ref|Schedule|Semaphore|Stream|SubscriptionRef|SynchronizedRef)\.[a-z]/,
  /\bDate\.now\(/,
  /\bwithTransaction\b/,
  // A lock, and the rules for which queued change waits for another.
  /\b(?:withPermit|with\w*Lock\b|lockFor\(|exclusive\(|oneAtATime\(|whileQueueHeld\(|\w+Gate\()/,
  /\b(?:DELETE FROM|INSERT (?:INTO|OR)|UPDATE (?:\w|\$\{))/,
];

/** The apps' React code. */
export const HOOK_CHECK: CodeCheck = {
  code: 'React code',
  directories: /^(?:packages\/app-state\/src|apps\/desktop\/renderer|apps\/ios\/(?:app|src))\//,
  heading: /^Hook check\b/i,
  logic: 'State logic',
  name: 'hook check',
  patterns: STATE_LOGIC,
  section: 'Hook check',
  skill: '.agents/skills/verify-hook/SKILL.md',
  skipLabel: 'skip-hook-check',
  wantsGaps: false,
};

/**
 * Sync, the queue of unsent changes, the mirrors, the requests to Google,
 * what an agent may do, the Mac's main process, and of the AI code the
 * files that download a model, ask a model server or read what is said.
 */
export const PROTOCOL_CHECK: CodeCheck = {
  code: 'Code outside React',
  directories:
    /^(?:packages\/(?:agent|db|google|sync)\/src\/|packages\/ai\/src\/(?:parakeetStore|phraseEnd|phraseReader|served)\.ts$|apps\/desktop\/electron\/)/,
  // The queue finds waiting changes by their error text. The Mac's files hold
  // a shell script run as administrator and what the sign-in asks Google for.
  exactWording:
    /^(?:packages\/(?:db|google|sync)\/|apps\/desktop\/electron\/(?:agent\/commandLink|auth\/loopbackFlow)\.ts$)/,
  heading: /^Protocol check\b/i,
  logic: 'The order of events',
  name: 'protocol check',
  patterns: ORDER_LOGIC,
  section: 'Protocol check',
  skill: '.agents/skills/verify-protocol/SKILL.md',
  skipLabel: 'skip-protocol-check',
  wantsGaps: true,
};

export const CODE_CHECKS: ReadonlyArray<CodeCheck> = [HOOK_CHECK, PROTOCOL_CHECK];

/** A file of the PR as GitHub lists it. */
export interface ChangedFile {
  /** How many lines changed: none in a file moved as it was. */
  readonly changes: number;
  readonly filename: string;
  /** Missing when nothing changed, and when the diff is too large for GitHub to show. */
  readonly patch?: string;
  readonly status: string;
}

const QUOTED = /(['"])((?:(?!\1)[^\\\n]|\\.)*)\1/g;

/** An Effect duration, e.g. '5 seconds': code, though it has a space. */
const DURATION = /^['"]\d+(?:\.\d+)? \w+['"]$/;

const isWording = (quoted: string): boolean => /\s/.test(quoted) && !DURATION.test(quoted);

/**
 * Code without its line breaks and, unless the check wants it exact, its
 * wording. A quoted text with a space in it is words for a person; one
 * without may be a `kind` or a key.
 */
const shape = (keepsWording: boolean, lines: ReadonlyArray<string>): string =>
  lines
    .map((line) =>
      line.replaceAll(QUOTED, (quoted: string) => {
        if (keepsWording) {
          return quoted.replaceAll(/\s/g, '␣');
        }
        return isWording(quoted) ? "''" : quoted;
      }),
    )
    .join('')
    .replaceAll(/\s/g, '');

/** A string, kept so that a `//` inside it stays; or a comment beside code, JSX braces and all. */
const STRING_OR_COMMENT =
  /((['"`])(?:\\.|(?!\2)[^\\])*\2)|\{\s*\/\*.*?\*\/\s*\}|\/\*.*?\*\/|(?:^|\s)\/\/.*$/g;

/** A line's code without its comments; empty for a comment, or one line of a longer one. */
const codeOf = (line: string): string => {
  const code = line.trim();
  return /^(?:\/\/|\/\*(?!.*\*\/)|\*)/.test(code)
    ? ''
    : code.replaceAll(STRING_OR_COMMENT, (_, kept: string | undefined) => kept ?? '').trim();
};

/** Lines taken out and the lines put in right there. */
interface Edit {
  readonly added: Array<string>;
  readonly removed: Array<string>;
}

/** The patch's edits, comments aside. */
const editsOf = (patch: string): ReadonlyArray<Edit> => {
  const edits: Array<Edit> = [];
  let last = ' ';
  for (const line of patch.split('\n')) {
    const sign = line.slice(0, 1);
    if (sign === '-' || sign === '+') {
      if (last === ' ' || (last === '+' && sign === '-')) {
        edits.push({ added: [], removed: [] });
      }
      const code = codeOf(line.slice(1));
      if (code !== '') {
        edits.at(-1)?.[sign === '+' ? 'added' : 'removed'].push(code);
      }
      last = sign;
    } else {
      last = ' ';
    }
  }
  return edits.filter(({ added, removed }) => added.join('\n') !== removed.join('\n'));
};

/** An edit with one of these patterns in it, a guard taken out as much as one put in, unless it only words a text anew. */
const editsLogic =
  (check: CodeCheck, file: string) =>
  ({ added, removed }: Edit): boolean =>
    shape(isExact(check, file), added) !== shape(isExact(check, file), removed) &&
    [...added, ...removed].some((line) => check.patterns.some((pattern) => pattern.test(line)));

/** The changed files a check answers for: `stateful` ones must be checked, `other` ones checked or explained. */
export interface FilesToCheck {
  readonly other: ReadonlyArray<string>;
  readonly stateful: ReadonlyArray<string>;
}

/** A check and what the PR changed of its code. */
export interface OwedCheck {
  /** The checked files whose code differs from the commit the section names (`checkedCode`), or that GitHub has no such commit. */
  readonly changedSince: ReadonlyArray<string> | 'no commit';
  readonly check: CodeCheck;
  readonly files: FilesToCheck;
}

/**
 * Sorts the changed files a check answers for. Comments don't count. A diff
 * GitHub left out counts as stateful. A file that moved has to be named
 * whatever changed in it: it may have new callers.
 */
export const filesToCheck = (check: CodeCheck, files: ReadonlyArray<ChangedFile>): FilesToCheck => {
  const other: Array<string> = [];
  const stateful: Array<string> = [];
  for (const { changes, filename, patch, status } of files) {
    if (!answersFor(check, filename) || status === 'removed') {
      continue;
    }
    const edits = editsOf(patch ?? '');
    if ((patch === undefined && changes > 0) || edits.some(editsLogic(check, filename))) {
      stateful.push(filename);
    } else if (edits.length > 0 || status === 'renamed') {
      other.push(filename);
    }
  }
  return { other, stateful };
};

/** Whether a file's code changed between two versions of it: comments and line breaks aside, and wording where the check allows. */
export const codeChanged = (check: CodeCheck, before: string, after: string): boolean => {
  const read = (text: string): string =>
    shape(check.exactWording !== undefined, text.split('\n').map(codeOf));
  return read(before) !== read(after);
};

const baseName = (file: string): string => file.slice(file.lastIndexOf('/') + 1);

/** What the check's section of the body says of the changed files. */
const readCheck = (
  check: CodeCheck,
  { other, stateful }: FilesToCheck,
  parts: ReadonlyArray<Section>,
) => {
  const files = [...stateful, ...other];
  const text = parts.find(({ heading }) => check.heading.test(heading))?.text ?? '';
  const lines = text.split('\n');
  const checked = lines.filter((line) => /^\s*[-*+]\s+\*\*Checked:?\*\*/i.test(line));
  // The reason follows the files: "- **Not checked** `a.tsx`: only its words change."
  const explained = lines.filter((line) =>
    /^\s*[-*+]\s+\*\*Not checked:?\*\*.*`[^`]+`[^`]*:\s*\S/i.test(line),
  );
  const names = files.map(baseName);
  // Both apps have a `useViewSwitch.ts`: a name two files share takes the path.
  const named = (within: ReadonlyArray<string>) => (file: string) => {
    const name = baseName(file);
    const shared = names.filter((each) => each === name).length > 1;
    return within.some(
      (line) => line.includes(`\`${file}\``) || (!shared && line.includes(`\`${name}\``)),
    );
  };
  return {
    commit: /^\*\*Checked at:?\*\*:?\s*`([0-9a-f]{7,40})`/im.exec(text)?.[1],
    hasChecked: checked.length > 0,
    isChecked: named(checked),
    isExplained: named(explained),
    text,
  };
};

/** The commit a check in the body ran on and the changed files it checked; undefined when it names no commit or file. */
export const checkedCode = (
  check: CodeCheck,
  body: string,
  changed: FilesToCheck,
): { readonly commit: string; readonly files: ReadonlyArray<string> } | undefined => {
  const { commit, isChecked } = readCheck(check, changed, bodySections(body));
  const files = [...changed.stateful, ...changed.other].filter(isChecked);
  return commit === undefined || files.length === 0 ? undefined : { commit, files };
};

/** The commit the check ran on: named, on GitHub, and with the checked code as it is now. */
const checkedAtGaps = (
  { name, section }: CodeCheck,
  commit: string | undefined,
  since: OwedCheck['changedSince'],
): ReadonlyArray<string> => {
  if (commit === undefined) {
    return [
      `"## ${section}" needs "**Checked at** \`<commit>\`": the pushed commit whose code the check last ran on.`,
    ];
  }
  if (since === 'no commit') {
    return [
      `"## ${section}" says it was checked at ${commit}, which is no commit on GitHub: name the pushed one with that code.`,
    ];
  }
  return since.length === 0
    ? []
    : [
        `Checked code changed after ${commit}: run the ${name} again on ${since.join(', ')} and name the new commit.`,
      ];
};

/** One check: every changed file of its code named, one with changed logic as checked, on the code as it is now. */
const checkGaps = (
  { changedSince, check, files }: OwedCheck,
  parts: ReadonlyArray<Section>,
): ReadonlyArray<string> => {
  const { other, stateful } = files;
  const { code, logic, section, skill, wantsGaps } = check;
  if (stateful.length + other.length === 0) {
    return [];
  }
  const { commit, hasChecked, isChecked, isExplained, text } = readCheck(check, files, parts);
  const unchecked = stateful.filter((file) => !isChecked(file));
  const silent = other.filter((file) => !isChecked(file) && !isExplained(file));
  return [
    ...(unchecked.length === 0
      ? []
      : [
          `${logic} changed: "## ${section}" needs a **Checked** line naming ${unchecked.join(', ')} (${skill}).`,
        ]),
    ...(silent.length === 0
      ? []
      : [
          `${code} changed: "## ${section}" needs a **Checked** line, or "**Not checked** \`file\`: <why>", naming ${silent.join(', ')}.`,
        ]),
    ...(hasChecked ? checkedAtGaps(check, commit, changedSince) : []),
    ...(hasChecked &&
    wantsGaps &&
    !/^\*\*Not covered:?\*\*(?::|(?!:))\s*(?!\*\*(?:Checked at|Against the reviews))\S/im.test(text)
      ? [`"## ${section}" needs "**Not covered:**": the steps and states the model leaves out.`]
      : []),
    ...(hasChecked && !/^\*\*Against the reviews:?\*\*(?::|(?!:))\s*\S/im.test(text)
      ? [
          `"## ${section}" ends with "**Against the reviews:**": what the rounds found in checked code that the check missed, or nothing.`,
        ]
      : []),
  ];
};

/** A line that starts a numbered entry at the left edge: an entry of the unfixed findings' section. */
const NUMBERED = /^\d+[.)]\s/;
/** A list item under any marker, at any indent: its text. */
const ITEM = /^\s*(?:\d+[.)]|[-*+])\s+(.*)$/;
/** How a finding ended, at the start of its line; the colon may sit inside the bold. */
const OUTCOME = /^\*\*(Fixed|Not fixed|Not a bug):?\*\*/i;

/** A round's own line as a list item: "- **Round 2** found nothing.", or one that names its reviewer first. */
const isRoundLine = (item: string): boolean => {
  const head = roundHead(item);
  return /^Round\b/i.test(head) || leadsRound(head);
};

/**
 * The findings' outcomes. In a review section every list item is a
 * finding, bar a round's own line, and starts with its outcome: a list
 * under a finding, a note as a bullet and a "Left as is" line would each
 * be a finding the check cannot place. Each finding marked Not fixed has
 * its entry in the section right after the decisions, where Nik decides
 * on it: the user section stays the first.
 */
const findingGaps = (
  parts: ReadonlyArray<Section>,
  reviews: ReadonlyArray<Section>,
): ReadonlyArray<string> => {
  const findings = reviews
    .flatMap(({ text }) => text.split('\n'))
    .flatMap((line) => {
      const item = ITEM.exec(line)?.[1];
      return item === undefined || isRoundLine(item)
        ? []
        : [{ line: line.trim(), outcome: OUTCOME.exec(item)?.[1]?.toLowerCase() }];
    });
  const bare = findings.find(({ outcome }) => outcome === undefined);
  const left = findings.filter(({ outcome }) => outcome === 'not fixed').length;
  const unfixed = parts.find(({ heading }) => NOT_FIXED_HEADING.test(heading));
  const before = unfixed === undefined ? undefined : parts[parts.indexOf(unfixed) - 1];
  const listed = unfixed?.text.split('\n').filter((line) => NUMBERED.test(line)).length ?? 0;
  const counts = `the reviews mark ${String(left)} **Not fixed**, "## ${NOT_FIXED_SECTION}" lists ${String(listed)}`;
  return [
    ...(bare === undefined
      ? []
      : [
          `A list item of a review section is a finding that starts with its outcome (**Fixed**, **Not fixed** or **Not a bug**), or a round's own line: "${bare.line}"`,
        ]),
    ...(unfixed !== undefined && !DECISIONS_HEADING.test(before?.heading ?? '')
      ? [`"## ${NOT_FIXED_SECTION}" comes right after "## Decisions".`]
      : []),
    ...(unfixed === undefined && left > 0
      ? [
          `No "## ${NOT_FIXED_SECTION}" section after "## Decisions", though the reviews mark ${String(left)} **Not fixed**.`,
        ]
      : []),
    ...(unfixed !== undefined && listed !== left
      ? [`Every finding left unfixed has one entry of its own: ${counts}.`]
      : []),
    ...(unfixed !== undefined && listed === 0 && left === 0
      ? [`"## ${NOT_FIXED_SECTION}" lists no finding: it goes when every real finding was fixed.`]
      : []),
  ];
};

/** The body as it renders: the template's comments and fenced examples aside. */
const readable = (body: string): string =>
  withoutFences(withoutComments(body).replaceAll('\r\n', '\n'));

const bodySections = (body: string): ReadonlyArray<Section> => sections(readable(body));

/** Everything the PR still lacks, as sentences for the check's output; empty when it is complete. */

export const missingParts = (pr: PullRequest): ReadonlyArray<string> => {
  const body = readable(pr.body);
  const parts = sections(body);
  const user = parts.find(({ heading }) => heading === USER_SECTION);
  // A reviewer counts when a review section's heading names it ("## After
  // review (Claude Opus 5.5, xhigh)") and its text records a round, or a
  // round's lead line in one "## After review" / "## Reviews" section names
  // it. A mention elsewhere ("Codex has not run yet.") is no round.
  const reviews = parts.filter(({ heading }) => REVIEW_HEADING.test(heading));
  const reviewedBy = (reviewer: keyof typeof REVIEWERS) =>
    reviews.some(
      ({ heading, text }) =>
        (REVIEWERS[reviewer].test(heading) && RECORDS_ROUND.test(text)) ||
        text
          .split('\n')
          .map(roundHead)
          .some((head) => leadsRound(head) && REVIEWERS[reviewer].test(head)),
    );
  return [
    ...openingGaps(body),
    ...userSectionGaps(parts),
    ...tryItGaps(parts),
    ...testsGaps(parts),
    ...pr.checks.flatMap((owed) => checkGaps(owed, parts)),
    ...(reviewedBy('Claude')
      ? []
      : [
          'No Claude Opus round recorded: the Opus rounds are owed, in "## After review (Claude Opus …)".',
        ]),
    ...(reviewedBy('Codex')
      ? []
      : ['No Codex round recorded: at least one is owed, in "## After review (Codex …)".']),
    ...findingGaps(parts, reviews),
    ...unfinished(body, parts),
    ...screenshotGaps(pr, user?.text ?? ''),
    ...decisionsGaps(pr, body),
  ];
};

/** The `PR complete` commit status: its state and its line of text. */
export interface CompleteStatus {
  readonly description: string;
  readonly state: 'failure' | 'success';
}

/** The longest description GitHub keeps on a commit status. */
const DESCRIPTION_MAX = 140;

/** Cut by characters, not UTF-16 units: the text quotes the body, and half an emoji would reach the API. */
const clip = (text: string): string => {
  const characters = Array.from(text);
  return characters.length <= DESCRIPTION_MAX
    ? text
    : `${characters.slice(0, DESCRIPTION_MAX - 1).join('')}…`;
};

/**
 * The status for a PR left unchecked (`skipped` says why: a draft, a bot's)
 * or one that owes `missing`, complete when that is empty. The run's log
 * lists every part; the description names the first.
 */
export const completeStatus = (
  verdict: { readonly missing: ReadonlyArray<string> } | { readonly skipped: string },
): CompleteStatus => {
  if ('skipped' in verdict) {
    return { description: clip(`Not checked: ${verdict.skipped}`), state: 'success' };
  }
  const [first] = verdict.missing;
  if (first === undefined) {
    return { description: 'Complete', state: 'success' };
  }
  const count = verdict.missing.length;
  return {
    description: clip(count === 1 ? `Owes: ${first}` : `Owes ${String(count)}, first: ${first}`),
    state: 'failure',
  };
};

/** What a PR's verdict is read from, as GitHub's API gives it. */
export interface VerdictInputs {
  readonly body: string | null;
  readonly draft: boolean;
  readonly head: { readonly sha: string };
  readonly labels: ReadonlyArray<{ readonly name: string }>;
}

/**
 * Whether the PR changed in anything its verdict reads between two reads
 * of it: a run that sees one after posting checks and posts again. Each
 * such change also starts a run of its own (the workflow's triggers).
 */
export const verdictInputsChanged = (before: VerdictInputs, after: VerdictInputs): boolean => {
  const labels = (pull: VerdictInputs) =>
    pull.labels
      .map(({ name }) => name)
      .toSorted()
      .join('\n');
  return (
    before.body !== after.body ||
    before.draft !== after.draft ||
    before.head.sha !== after.head.sha ||
    labels(before) !== labels(after)
  );
};
