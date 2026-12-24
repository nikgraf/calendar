// The model's counterexample as a person's steps, on a real hook bundle.
import { resolve } from 'node:path';
import { captureReleaseTraceAsync } from '@0no-co/react-tla';
for (const bundle of ['shipped.mjs', 'fixed.mjs']) {
  const { useDraftThread, Effect } = await import(resolve(bundle));
  const item = (title) => ({ date: '2027-01-04', endTime: '11:00', isAllDay: false, startTime: '10:00', title });
  let answer, thread; const said = {};
  const tick = async (s) => { for (let i = 0; i < 6; i++) { await new Promise((r) => setImmediate(r)); s.flush(); } s.drain(); };
  console.log('\n' + bundle);
  await captureReleaseTraceAsync({
    component(R) { globalThis.__R = R; thread = useDraftThread({ backend: {}, finder: () => new Promise(() => {}), reader: { change: () => new Promise((r) => { answer = r; }) }, timeZone: 'UTC' });
      return R.createElement('p', null, thread.state.drafts[0]?.item.prefill.title ?? ''); },
    async steps(s) {
      const show = (what) => console.log(what.padEnd(46), 'busy', thread.busy, '| title', thread.state.drafts[0]?.item.prefill.title, '| reply', 'reply' in said ? said.reply ?? 'taken' : '-');
      s.input('open', () => thread.open({ item: { kind: 'event', prefill: item('Standup') } })); await tick(s); show('open a saved series');
      s.input('find', () => void thread.phrase('find an hour tomorrow', { canStart: false, fallbackDate: '2027-01-04' })); await tick(s); show('say "find an hour tomorrow"');
      s.input('drop', () => thread.drop()); await tick(s); show('keep talking: dictation takes it back');
      s.input('change', () => void thread.phrase('find an hour tomorrow and call it Planning', { canStart: false, fallbackDate: '2027-01-04' }).then((m) => { said.reply = m; })); await tick(s); show('the grown phrase is read as a change');
      s.input('scope', () => thread.dropSlots()); await tick(s); show('click "Apply to: All events"');
      s.input('answer', () => answer({ kind: 'parsed', prefill: item('Planning') })); await tick(s); show('the model answers');
    } });
}
process.exit(0);
