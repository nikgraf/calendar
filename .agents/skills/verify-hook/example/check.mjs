import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditPublicBoundary, checkModule, consumerVerdict, moduleIndex, moduleLibraries, stageProfile, stateCounts, tree, withScratch } from '@0no-co/react-tla';
const model = readFileSync('DraftThread.tla', 'utf8');
const props = ['OnlyAsked', 'NoneLost', 'ScopeSaid', 'BusyExact', 'ThreadFolds'];
const index = moduleIndex(tree);
const cfg = ({ turns = 3, hands = 2, fixed = true, gated = true, fault = 'none', inv = props }) =>
  `SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\nCONSTANTS\n Turns = ${turns}\n MaxHands = ${hands}\n Fixed = ${fixed ? 'TRUE' : 'FALSE'}\n Gated = ${gated ? 'TRUE' : 'FALSE'}\n Fault = "${fault}"\n` + inv.map((p) => `INVARIANT ${p}\n`).join('');
withScratch('draft-thread-', (dir) => {
  let n = 0;
  const run = (options) => {
    const config = cfg(options);
    const home = join(dir, String(n++));
    const file = stageProfile(home, 'DraftThread', model, config);
    const res = checkModule('DraftThread.tla', 'DraftThread.cfg', home, 1, moduleLibraries(tree, index, file));
    const hit = /(?:Invariant|property) (\w+) is violated/.exec(res.output)?.[1];
    console.log(JSON.stringify(options), '-> exit', res.status, hit ?? '', JSON.stringify(stateCounts(res.output)));
    if (![0, 12].includes(res.status)) console.log(res.output.slice(0, 3000));
    return { config, file, res };
  };
  console.log('== as shipped');
  for (const p of props) {
    const { res } = run({ fixed: false, inv: [p] });
    if (process.argv.includes('--trace') && p === 'NoneLost') console.log(res.output);
  }
  console.log('== fixed');
  const pristine = run({});
  const alternates = [run({ turns: 2, hands: 3 }), run({ turns: 4, hands: 2 })];
  const faults = {};
  for (const [p, fault] of Object.entries({ OnlyAsked: 'stale', NoneLost: 'swallow', ScopeSaid: 'mute', BusyExact: 'finally', ThreadFolds: 'closure' })) {
    faults[p] = run({ fault, inv: [p] }).res;
    assert.equal(run({ fault, inv: props.filter((q) => q !== p) }).res.status, 0, 'fault not isolated: ' + p);
  }
  const witnesses = ['NeverLands', 'NeverScoped', 'NeverRace'].map((name) => ({ name, run: run({ inv: [name] }).res }));
  console.log('== without the caller\'s one-phrase gate');
  for (const p of props) run({ gated: false, inv: [p] });
  const audit = auditPublicBoundary([pristine.file], { declaredPremises: {} });
  console.log('premises', audit.requiredPremises);
  const grade = consumerVerdict({ pristine: pristine.res, pristineConfig: pristine.config, alternates: alternates.map((a) => a.res),
    properties: props.map((name) => ({ name, statement: name })), faults, witnesses, modelFiles: [pristine.file],
    declaredPremises: {}, projection: 'drained' });
  console.log('== verdict', grade.pass, grade.verdict, grade.reasons, grade.claim.caveats, JSON.stringify(grade.claim.notices));
});
