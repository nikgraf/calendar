#!/usr/bin/env node
// The hook sweep: which files with React state were checked against a model,
// at which version, and what comes next. State is on this branch
// (state.json, README.md, reports/); every command syncs with GitHub first.
//
//   status                      what runs, what is free, whether to start more
//   claim                       takes the next job, prints it as JSON
//   thread <id> <threadId>      notes the T3 thread that works on a job
//   nudge <id>                  counts one reminder sent to a stopped thread
//   record <id> <result.json> [report.md]   the results of a job (TASK.md has the form)
//   finish <id>                 frees the job's slot
//   stall <id> <why>            frees the slot and lists the job for Nik
//   render                      writes README.md again
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const LOCAL = join(ROOT, '.local');
const REPO = 'nikgraf/calendar';
const MAX_RUNNING = 2;
const MAX_OPEN_PRS = 20;
const LIMITS = { diskGb: 12, load: 6, processes: 950 };
/** How much one session takes on: a file at or above this gets one of its own. */
const BUDGET = 40;
const MAX_FILES = 8;
const VERDICTS = ['correct', 'fixed', 'rare bug', 'needs Nik', 'nothing to model'];

const run = (command, args) =>
  execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const git = (...args) => run('git', args);
const quiet = (action) => {
  try {
    return action();
  } catch {
    return undefined;
  }
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

mkdirSync(LOCAL, { recursive: true });
const localFile = (name) => join(LOCAL, name);
const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback);
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** Two sessions share this clone: one command at a time. */
const locked = async (action) => {
  const lock = localFile('lock');
  for (let tries = 0; ; tries++) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      const made = quiet(() => statSync(lock).mtimeMs);
      if (made !== undefined && Date.now() - made > 15 * 60_000) {
        rmSync(lock, { force: true, recursive: true });
      } else if (tries > 600) {
        throw new Error('the clone stayed locked for ten minutes');
      } else {
        sleep(1000);
      }
    }
  }
  try {
    return await action();
  } finally {
    rmSync(lock, { force: true, recursive: true });
  }
};

const sync = () => {
  git('fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  git('fetch', '-q', 'origin', '+refs/heads/hook-checks:refs/remotes/origin/hook-checks');
  // What was not pushed is dropped: GitHub's copy is the state.
  git('reset', '-q', '--hard', 'origin/hook-checks');
};

const readState = () => readJson(join(ROOT, 'state.json'), undefined);

/** The rule of the `PR complete` check, as it is on main, decides what counts as changed code. */
const loadRule = async () => {
  const path = localFile('prComplete.ts');
  writeFileSync(path, git('show', 'origin/main:scripts/prComplete.ts'));
  return await import(pathToFileURL(path).href);
};

const HOOKS =
  '(^|[^A-Za-z.])(React\\.)?use(State|Reducer|Ref|Effect|LayoutEffect|InsertionEffect|EffectEvent|Latest|Loaded|Action|SyncExternalStore|Transition|Optimistic|DeferredValue)(<[^(]*>)?\\(';

/** Every file on main with React state, refs, effects or async UI logic. */
const inventory = () =>
  git('grep', '-lE', HOOKS, 'origin/main', '--', 'packages', 'apps/desktop', 'apps/ios')
    .trim()
    .split('\n')
    .map((line) => line.slice('origin/main:'.length))
    .filter((file) => /\.tsx?$/.test(file) && !/\.(test|e2e|spec)\.|\/e2e\/|\/testing\/|\.d\.ts$/.test(file));

const WEIGHTS = [
  [/\bawait\b|\.(?:then|catch|finally)\(/g, 3],
  [/\b(?:setTimeout|setInterval|requestAnimationFrame|queueMicrotask)\(/g, 4],
  [/\buse(?:Effect|LayoutEffect|InsertionEffect|SyncExternalStore)\b\(/g, 4],
  [/\buse(?:Ref|Latest)\b(?:<[^(]*>)?\(/g, 3],
  [/\buse(?:Reducer|Action|Loaded|Transition|Optimistic|DeferredValue)\b(?:<[^(]*>)?\(/g, 3],
  [/\buseState\b(?:<[^(]*>)?\(/g, 1],
  [/\.current\b/g, 1],
];
/** How much can go wrong with the order of events: promises, timers, effects and refs. */
const score = (text) => WEIGHTS.reduce((sum, [pattern, weight]) => sum + weight * (text.match(pattern)?.length ?? 0), 0);

const textAt = (sha, file) => {
  if (quiet(() => git('cat-file', '-e', `${sha}^{commit}`)) === undefined) {
    quiet(() => git('fetch', '-q', 'origin', sha));
  }
  return quiet(() => git('show', `${sha}:${file}`));
};

/** The merged PR that last changed the file, when its body says it checked it. */
const checkedByPr = (file, rule) => {
  const [sha, subject] = git('log', '-1', '--format=%H%x09%s', 'origin/main', '--', file).trim().split('\t');
  const number = /\(#(\d+)\)$/.exec(subject ?? '')?.[1];
  // The check is part of a PR since #525.
  if (number === undefined || Number(number) <= 525) {
    return undefined;
  }
  const cache = readJson(localFile('prs.json'), {});
  if (cache[number] === undefined) {
    const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', sha).trim().split('\n');
    const body = JSON.parse(run('gh', ['pr', 'view', number, '--repo', REPO, '--json', 'body'])).body;
    cache[number] = rule.checkedCode(body, { other: files, stateful: [] })?.files ?? [];
    writeJson(localFile('prs.json'), cache);
  }
  return cache[number].includes(file) ? Number(number) : undefined;
};

/** Every file with where it stands: `current` when it was checked with the code it has on main. */
const survey = (state, rule) =>
  inventory()
    .map((file) => {
      const text = git('show', `origin/main:${file}`);
      const result = state.files[file];
      const same = result?.commits.some((sha) => {
        const before = textAt(sha, file);
        return before !== undefined && !rule.codeChanged(before, text);
      });
      const byPr = same ? undefined : checkedByPr(file, rule);
      return { byPr, current: same === true || byPr !== undefined, file, result, score: score(text) };
    })
    .toSorted((a, b) => b.score - a.score || a.file.localeCompare(b.file));

/** The part of the app a file belongs to: files of one area may share a session. */
const areaOf = (file) => dirname(file);

const heldFiles = (state) =>
  new Set([...Object.values(state.running), ...state.stalled].flatMap(({ files }) => files));

/** The riskiest file still open, with more of its folder while they fit one session. */
const nextGroup = (state, files) => {
  const held = heldFiles(state);
  const open = files.filter(({ current, file }) => !current && !held.has(file));
  const [first] = open;
  if (first === undefined) {
    return undefined;
  }
  const group = [first];
  let sum = first.score;
  for (const each of open.slice(1)) {
    if (areaOf(each.file) === areaOf(first.file) && sum + each.score <= BUDGET && group.length < MAX_FILES) {
      group.push(each);
      sum += each.score;
    }
  }
  return group.map(({ file }) => file);
};

const openPrs = (state) =>
  JSON.parse(
    run('gh', ['pr', 'list', '--repo', REPO, '--state', 'open', '--limit', '200', '--json', 'number,title,headRefName,isDraft']),
  ).filter(({ headRefName, number }) => headRefName.startsWith('todo/hook-sweep-') || state.prs.includes(number));

const machine = () => {
  const disk = statfsSync(ROOT);
  const now = {
    diskGb: Math.round((disk.bavail * disk.bsize) / 1e9),
    load: Math.round(loadavg()[0] * 10) / 10,
    processes: run('ps', ['ax']).trim().split('\n').length - 1,
  };
  const busy = [
    ...(now.diskGb < LIMITS.diskGb ? [`only ${now.diskGb} GB of disk free`] : []),
    ...(now.load > LIMITS.load ? [`load ${now.load}`] : []),
    ...(now.processes > LIMITS.processes ? [`${now.processes} processes`] : []),
  ];
  return { ...now, busy };
};

/** Running jobs that may still open a pull request: they count towards the limit. */
const withoutPr = (state, prs) =>
  Object.keys(state.running).filter((id) => !prs.some(({ headRefName }) => headRefName === `todo/hook-sweep-${id}`));

/** Why no job may start now, or undefined. */
const blocked = (state, prs, computer) =>
  Object.keys(state.running).length >= MAX_RUNNING
    ? `${MAX_RUNNING} jobs are running`
    : prs.length + withoutPr(state, prs).length >= MAX_OPEN_PRS
      ? `${prs.length} pull requests wait for Nik, and running jobs may open ${withoutPr(state, prs).length} more`
      : computer.busy.length > 0
        ? `the machine is busy: ${computer.busy.join(', ')}`
        : undefined;

const link = (number) => `[#${number}](https://github.com/${REPO}/pull/${number})`;
const name = (file) => file.slice(file.lastIndexOf('/') + 1);
const list = (items, none) => (items.length === 0 ? [none] : items.map((item) => `- ${item}`));

const render = (state, files, prs) => {
  const done = files.filter(({ current }) => current);
  const open = files.filter(({ current }) => !current);
  const rare = Object.entries(state.files).flatMap(([file, { notes, report }]) =>
    (notes ?? []).map((note) => `\`${name(file)}\`: ${note}${report === undefined ? '' : ` ([report](${report}))`}`),
  );
  const jobs = Object.entries(state.running).map(
    ([id, { files: held, since, title }]) =>
      `**${id}**: ${title ?? held.map((file) => `\`${name(file)}\``).join(', ')} (since ${since.slice(0, 16).replace('T', ' ')} UTC)`,
  );
  writeFileSync(
    join(ROOT, 'README.md'),
    [
      '# Hook checks',
      '',
      `**${done.length} of ${files.length} files with React state are checked at their current version.** Updated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
      '',
      'Each is modelled with react-tla and the real code run against the model, within stated bounds ([how](https://github.com/nikgraf/calendar/blob/main/.agents/skills/verify-hook/SKILL.md)). A file whose code changes goes back in the queue, unless its pull request checked it.',
      '',
      '## Running now',
      '',
      ...list(jobs, 'Nothing.'),
      ...(state.waiting.length === 0 ? [] : ['', `Before the queue: ${state.waiting.map(({ title }) => title).join('; ')}.`]),
      '',
      '## Pull requests waiting for you',
      '',
      ...list(prs.map(({ isDraft, number, title }) => `${link(number)} ${title}${isDraft ? ' (draft)' : ''}`), 'None.'),
      '',
      '## Rare bugs and open questions, your call',
      '',
      ...list(rare, 'None.'),
      ...(state.stalled.length === 0
        ? []
        : ['', '## Stopped, needs a look', '', ...state.stalled.map(({ files: held, id, title, why }) => `- **${id}**: ${title ?? held.map(name).join(', ')}. ${why}`)]),
      '',
      `## Checked (${done.length})`,
      '',
      '| File | Result | Checked | Code | PR |',
      '| --- | --- | --- | --- | --- |',
      ...done.map(({ byPr, file, result }) =>
        byPr === undefined
          ? `| \`${file}\` | ${result.report === undefined ? result.verdict : `[${result.verdict}](${result.report})`} | ${result.date} | \`${result.commits.at(-1).slice(0, 8)}\` | ${result.pr === undefined ? '' : link(result.pr)} |`
          : `| \`${file}\` | checked by its PR | | | ${link(byPr)} |`,
      ),
      '',
      `## Still to check (${open.length}), riskiest first`,
      '',
      '| File | Risk | |',
      '| --- | --- | --- |',
      ...open.map(({ file, result, score: risk }) => `| \`${file}\` | ${risk} | ${result === undefined ? '' : `changed since ${result.date}`} |`),
      '',
    ].join('\n'),
  );
};

/** Applies a change to the state and pushes it; another push in between starts it over. */
const change = async (message, mutate) => {
  let failure = '';
  for (let tries = 0; tries < 5; tries++) {
    sync();
    const state = readState();
    const rule = await loadRule();
    const files = survey(state, rule);
    const result = await mutate(state, files);
    writeJson(join(ROOT, 'state.json'), state);
    render(state, survey(state, rule), openPrs(state));
    git('add', '-A');
    if (quiet(() => git('diff', '--cached', '--quiet')) !== undefined) {
      return result;
    }
    git('commit', '-q', '--no-verify', '-m', message);
    try {
      git('push', '-q', 'origin', 'HEAD:refs/heads/hook-checks');
      return result;
    } catch (error) {
      failure = String(error.stderr || error.message);
    }
    sleep(2000);
  }
  throw new Error(`could not push to hook-checks: ${failure}`);
};

const threads = () => readJson(localFile('threads.json'), {});
const job = (state, id) => {
  const found = state.running[id];
  if (found === undefined) {
    throw new Error(`no running job ${id}; running: ${Object.keys(state.running).join(', ') || 'none'}`);
  }
  return found;
};

const readResult = (path, held) => {
  const { commits, files, pr } = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(commits) || commits.length === 0 || !commits.every((sha) => /^[0-9a-f]{40}$/.test(sha))) {
    throw new Error('"commits" lists the full ids of the pushed commits that were checked');
  }
  for (const [file, { notes, verdict }] of Object.entries(files)) {
    if (!VERDICTS.includes(verdict)) {
      throw new Error(`${file}: the verdict is one of ${VERDICTS.join(', ')}`);
    }
    if ((verdict === 'rare bug' || verdict === 'needs Nik') && !(notes?.length > 0)) {
      throw new Error(`${file}: "${verdict}" needs a note that says what`);
    }
    if (!commits.some((sha) => textAt(sha, file) !== undefined)) {
      throw new Error(`${file} is in none of the commits`);
    }
  }
  const left = held.filter((file) => files[file] === undefined);
  if (left.length > 0) {
    throw new Error(`no result for ${left.join(', ')}`);
  }
  return { commits, files, pr };
};

const COMMANDS = {
  claim: async () =>
    await change('Start the next check', (state, files) => {
      const why = blocked(state, openPrs(state), machine());
      if (why !== undefined) {
        return { blocked: why };
      }
      const since = new Date().toISOString();
      const first = state.waiting.shift();
      if (first !== undefined) {
        const { thread, ...rest } = first;
        state.running[first.id] = { files: first.files, since, title: first.title };
        return { kind: 'existing thread', ...rest, thread: thread ?? threads()[first.id]?.thread };
      }
      const group = nextGroup(state, files);
      if (group === undefined) {
        return { blocked: 'every file is checked at its current version' };
      }
      const id = String(++state.last).padStart(3, '0');
      state.running[id] = { files: group, since };
      return { branch: `todo/hook-sweep-${id}`, files: group, id, kind: 'new thread' };
    }),
  finish: async (id) =>
    await change(`Finish ${id}`, (state) => {
      const { files, title } = job(state, id);
      const missing = title === undefined ? files.filter((file) => state.files[file]?.job !== id) : [];
      if (missing.length > 0) {
        throw new Error(`record the results first: ${missing.join(', ')}`);
      }
      delete state.running[id];
      return { finished: id };
    }),
  nudge: (id) => {
    const all = threads();
    all[id] = { ...all[id], nudges: (all[id]?.nudges ?? 0) + 1 };
    writeJson(localFile('threads.json'), all);
    return { id, nudges: all[id].nudges };
  },
  record: async (id, path, report) =>
    await change(`Results of ${id}`, (state) => {
      const { commits, files, pr } = readResult(path, job(state, id).files);
      if (report !== undefined) {
        mkdirSync(join(ROOT, 'reports'), { recursive: true });
        writeFileSync(join(ROOT, 'reports', `${id}.md`), readFileSync(report, 'utf8'));
      }
      for (const [file, { notes, verdict }] of Object.entries(files)) {
        state.files[file] = {
          commits,
          date: new Date().toISOString().slice(0, 10),
          job: id,
          ...(notes?.length > 0 ? { notes } : {}),
          ...(pr === undefined ? {} : { pr }),
          ...(report === undefined ? {} : { report: `reports/${id}.md` }),
          verdict,
        };
      }
      if (pr !== undefined && !state.prs.includes(pr)) {
        state.prs.push(pr);
      }
      return { recorded: Object.keys(files) };
    }),
  render: async () => await change('Update the page', () => ({ rendered: true })),
  stall: async (id, ...why) =>
    await change(`Stop ${id}`, (state) => {
      const { files, title } = job(state, id);
      delete state.running[id];
      state.stalled.push({ files, id, ...(title === undefined ? {} : { title }), why: why.join(' ') });
      return { stalled: id };
    }),
  status: async () => {
    sync();
    const state = readState();
    const files = survey(state, await loadRule());
    const prs = openPrs(state);
    const computer = machine();
    const known = threads();
    return {
      blocked: blocked(state, prs, computer) ?? null,
      checked: `${files.filter(({ current }) => current).length} of ${files.length}`,
      machine: computer,
      next: state.waiting[0]?.title ?? nextGroup(state, files) ?? null,
      openPullRequests: prs.map(({ number }) => number),
      running: Object.entries(state.running).map(([id, each]) => ({ id, ...each, nudges: 0, ...known[id] })),
      stalled: state.stalled,
    };
  },
  thread: (id, thread) => {
    const all = threads();
    all[id] = { nudges: 0, thread };
    writeJson(localFile('threads.json'), all);
    return { id, thread };
  },
};

const [command, ...args] = process.argv.slice(2);
const action = COMMANDS[command];
if (action === undefined) {
  console.error(`usage: sweep.mjs ${Object.keys(COMMANDS).join('|')}`);
  process.exitCode = 2;
} else {
  try {
    console.log(JSON.stringify(await locked(async () => await action(...args)), null, 2));
  } catch (error) {
    console.error(String(error.stderr || error.message));
    process.exitCode = 1;
  }
}
