// node replay.mjs <bundle> <fixed:true|false> [depth] [walks]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { captureReleaseTraceAsync, checkModule, moduleIndex, moduleLibraries, stageProfile, stateCounts, tree, withScratch } from '@0no-co/react-tla';
const [bundle, fixedArg, depthArg = '5', walksArg = '300'] = process.argv.slice(2);
const { useDraftThread, Effect } = await import(resolve(bundle));
const TURNS = 3, HANDS = 2, zone = 'UTC';
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const prefill = (title, location) => ({ date: day(1), endTime: '11:00', isAllDay: false, startTime: '10:00', title, ...(location ? { location } : {}) });
const macro = () => new Promise((r) => setImmediate(r));
const num = (text) => Number(/(\d+)$/.exec(text)[1]);

/** One run of the real hook. `pick(offers, step)` says the next input, or undefined to stop. */
async function run(saved, pick) {
  const model = new Map(), lookup = new Map();
  const results = Array(TURNS).fill('none');
  let said = 0, sending = 0, hands = 0, thread, op = ['open', 0, 'none'];
  const gate = (map, t) => new Promise((ok, no) => map.set(t, { ok, no }));
  const parsed = (t) => ({ kind: 'parsed', prefill: prefill(`Thing ${t}`, `Place ${t}`) });
  const props = {
    backend: {
      getEventsInRange: () => Effect.succeed([]), listAccounts: () => Effect.succeed([]),
      contactsNamed: () => Effect.succeed([]),
      placeCandidates: ({ location }) => Effect.promise(() => gate(lookup, num(location))),
    },
    finder: ({ phrase }) => gate(model, num(phrase)),
    reader: { change: ({ utterance }) => gate(model, num(utterance)), first: ({ phrase }) => gate(model, num(phrase)) },
    timeZone: zone,
  };
  const offers = () => [
    ...(sending === 0 && said < TURNS ? [['say', said + 1, 'change'], ['say', said + 1, 'find']] : []),
    ...[...model.keys()].flatMap((t) => ['ok', 'reject', 'fail'].map((h) => ['answer', t, h])),
    ...[...lookup.keys()].map((t) => ['lookup', t, 'none']),
    ...(sending ? [['drop', 0, 'none']] : []),
    ...(hands < HANDS ? [['undo', 0, 'none']] : []),
    ...(hands < HANDS && saved ? [['scope', 0, 'none']] : []),
  ];
  const kinds = {};
  const act = ([name, t, arg]) => {
    if (name === 'say') {
      said = t; sending = t; kinds[t] = arg;
      const settle = (message, threw) => {
        if (sending === t) sending = 0;
        results[t - 1] = threw ? 'message' : message === undefined ? 'taken' : message.startsWith('“Apply to”') ? 'scope' : 'message';
      };
      thread.phrase(arg === 'find' ? `find time for thing ${t}` : `make it thing ${t}`, { canStart: !saved, fallbackDate: day(1) })
        .then((m) => settle(m, false), () => settle(undefined, true));
    } else if (name === 'answer') {
      const { ok, no } = model.get(t); model.delete(t);
      if (arg === 'fail') no(new Error('model gone'));
      else if (arg === 'reject') ok({ kind: 'rejected', reason: 'No.' });
      else ok(kinds[t] === 'find'
        ? { kind: 'parsed', constraints: { durationMinutes: 30, windowStartDate: day(t + 1), windowEndDate: day(t + 1) } }
        : parsed(t));
    } else if (name === 'lookup') { const { ok } = lookup.get(t); lookup.delete(t); ok([]); }
    else if (name === 'drop') { sending = 0; thread.drop(); }
    else { hands += 1; if (name === 'undo') thread.undo(); else thread.dropSlots(); }
  };
  const seen = [];
  const capture = await captureReleaseTraceAsync({
    component(R) {
      globalThis.__R = R;
      thread = useDraftThread(props);
      return R.createElement('p', null, JSON.stringify({ busy: thread.busy, thread: thread.state.steps.map((s) => num(s.utterance)) }));
    },
    read: () => ({ step: seen.length }),
    async steps(s) {
      const settle = async () => {
        for (let i = 0; i < 6; i++) { await macro(); s.flush(); }
        s.drain();
        // "Taken" is a landing exactly when the committed thread took the words in.
      };
      if (saved) s.input('open', () => thread.open({ item: { kind: 'event', prefill: prefill('Saved') } }));
      await settle();
      seen.push({ op, offers: offers(), results: [...results] });
      for (let i = 0; ; i++) {
        op = pick(offers(), i);
        if (!op) break;
        s.input(op.join(' '), () => act(op));
        await settle();
        seen.push({ op, offers: offers(), results: [...results] });
      }
    },
  });
  const rows = capture.rows.filter((r) => r.kind === 'drained');
  assert.equal(rows.length, seen.length);
  assert.equal(capture.reactVersion, '19.3.1');
  const taken = {};
  let before = [];
  return seen.map((entry, i) => {
    const shown = JSON.parse(rows[i].text);
    entry.results.forEach((r, k) => { if (r === 'taken' && !taken[k]) taken[k] = shown.thread.includes(k + 1) && !before.includes(k + 1) ? 'landed' : 'silent'; });
    before = shown.thread;
    return { saved, ...entry, ...shown, results: entry.results.map((r, k) => (r === 'taken' ? taken[k] : r)) };
  });
}

const traces = [];
const same = (a, b) => a.join() === b.join();
// Every input word up to the depth, each prefix observed.
async function all(saved, word, depth) {
  let next;
  const trace = await run(saved, (offers, i) => { if (i < word.length) { assert.ok(offers.some((o) => same(o, word[i]))); return word[i]; } next = offers; return undefined; });
  if (depth === 0 || next.length === 0) { traces.push(trace); return; }
  for (const o of next) await all(saved, [...word, o], depth - 1);
}
const started = Date.now();
for (const saved of [true, false]) await all(saved, [], Number(depthArg));
const words = traces.length;
// Long walks to the end of a conversation, from a fixed seed.
let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
for (let i = 0; i < Number(walksArg); i++) traces.push(await run(i % 3 !== 0, (offers, n) => (n < 24 && offers.length ? offers[rnd(offers.length)] : undefined)));
console.log(`real hook: ${words} exhaustive words of depth ${depthArg}, ${walksArg} walks, longest ${Math.max(...traces.map((t) => t.length - 1))} inputs, ${Date.now() - started} ms`);

const S = (v) => JSON.stringify(v);
const tup = ([a, b, c]) => `<<${S(a)},${b},${S(c)}>>`;
const row = (r) => `[saved|->${r.saved ? 'TRUE' : 'FALSE'},name|->${S(r.op[0])},t|->${r.op[1]},arg|->${S(r.op[2])},busy|->${r.busy ? 'TRUE' : 'FALSE'},thread|-><<${r.thread}>>,results|-><<${r.results.map(S)}>>,offers|->{${r.offers.map(tup)}}]`;
const index = moduleIndex(tree);
const grade = (list, fixed, inv) => withScratch('replay-', (dir) => {
  const source = readFileSync('Replay.tla', 'utf8').replace('CONSTANT Traces', `Traces == <<${list.map((t) => `<<${t.map(row).join(',\n')}>>`).join(',\n')}>>`);
  const cfg = `SPECIFICATION RSpec\nCHECK_DEADLOCK TRUE\nCONSTANTS\n Turns = ${TURNS}\n MaxHands = ${HANDS}\n Fixed = ${fixed ? 'TRUE' : 'FALSE'}\n Gated = TRUE\n Fault = "none"\nINVARIANT ${inv}\n`;
  const file = stageProfile(join(dir, 'm'), 'Replay', source, cfg, { 'DraftThread.tla': readFileSync('DraftThread.tla', 'utf8') });
  return checkModule('Replay.tla', 'Replay.cfg', join(dir, 'm'), 1, moduleLibraries(tree, index, file));
});
const report = (label, fixed) => {
  let bad = 0, states = 0, first;
  for (let i = 0; i < traces.length; i += 200) {
    const res = grade(traces.slice(i, i + 200), fixed, 'Conforms');
    if (res.status !== 0) { bad += 1; first ??= res.output; } else states += stateCounts(res.output).distinct;
  }
  console.log(`${label}: ${bad === 0 ? 'every trace accepted' : `${bad} batch(es) rejected`}, ${states} states`);
  return first;
};
const want = fixedArg === 'true';
const why = report(`model Fixed=${want}`, want);
if (why) console.log(why.slice(-2500));
report(`model Fixed=${!want} (control)`, !want);
console.log('end of a trace reached:', grade(traces.slice(0, 5), want, 'NotAllRead').status === 12);
const bent = structuredClone(traces[0]); bent.at(-1).busy = !bent.at(-1).busy;
console.log('tampered row rejected:', grade([bent], want, 'Conforms').status === 12);
process.exit(0);
