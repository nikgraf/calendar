import { type EndpointProbe, type ServedKind, SERVED_DEFAULTS } from '@calendar/ai';
import { type ModelChoice, useAction, useLatest } from '@calendar/app-state';
import { useRef, useState } from 'react';
import {
  modelChoice,
  type ModelChoiceView,
  setModelChoice,
  testServer,
  useModelChoice,
} from '../../modelChoice.ts';
import { ActionRow, CheckRow, FieldRow, Section } from '../GroupedList.tsx';

const KINDS: ReadonlyArray<{ readonly kind: ModelChoice['kind']; readonly title: string }> = [
  { kind: 'own', title: 'On This iPhone' },
  { kind: 'ollama', title: 'Ollama' },
  { kind: 'openai', title: 'Custom Endpoint' },
];

/** Where the test of the server and key in the fields stands: `idle` again once either is edited. */
type Probe =
  | { readonly kind: 'idle' }
  | { readonly kind: 'probing' }
  | { readonly kind: 'done'; readonly result: EndpointProbe };

/** A test's answer as the Test row's line. */
const probeLine = (result: EndpointProbe): string =>
  result.reachable
    ? result.models.length > 0
      ? `Reachable · ${String(result.models.length)} ${result.models.length === 1 ? 'model' : 'models'}`
      : 'Reachable'
    : result.unauthorized
      ? 'The server refused the API key'
      : `Not reachable${result.error ? ` — ${result.error}` : ''}`;

/**
 * The server's fields, as kept or as typed since: URL, model and (for a
 * custom endpoint) the key, with Test and Save. A key typed is tried by
 * Test and kept by Save; left empty, the kept one stays.
 */
function ServerFields({
  choice,
  kind,
}: {
  readonly choice: ModelChoiceView;
  readonly kind: ServedKind;
}) {
  const [baseUrl, setBaseUrl] = useState(choice.baseUrl);
  const [model, setModel] = useState(choice.model);
  const [apiKey, setApiKey] = useState('');
  const [probe, setProbe] = useState<Probe>({ kind: 'idle' });
  const saving = useAction();
  // Counts tests and edits of what they ask with: only an answer to the
  // latest is taken. An edit drops the answer on show for good. Compared
  // with the fields instead, a refusal came back once Save emptied the key
  // field, beside the key that was just saved.
  const latest = useRef(0);
  const dropTest = () => {
    latest.current += 1;
    setProbe({ kind: 'idle' });
  };
  const editUrl = (value: string) => {
    dropTest();
    setBaseUrl(value);
  };
  const editKey = (value: string) => {
    dropTest();
    setApiKey(value);
  };
  const fields = useLatest({ apiKey, baseUrl, model });
  const dirty = baseUrl !== choice.baseUrl || model !== choice.model || apiKey !== '';

  const test = async () => {
    latest.current += 1;
    const mine = latest.current;
    setProbe({ kind: 'probing' });
    const result = await testServer({ apiKey, baseUrl, kind });
    if (mine !== latest.current) {
      return;
    }
    setProbe({ kind: 'done', result });
    const [first] = result.models;
    if (result.reachable && first !== undefined) {
      setModel((current) => (current === '' ? first : current));
    }
  };

  const save = () =>
    void saving.run(async () => {
      await setModelChoice({ ...(apiKey === '' ? {} : { apiKey }), baseUrl, model });
      const now = fields.current;
      if (now.apiKey !== apiKey || now.baseUrl !== baseUrl || now.model !== model) {
        // Changed since: they stay, to be saved in turn. A test since may
        // have asked with the key this save just replaced.
        dropTest();
        return;
      }
      // The fields take what was kept (a URL without its trailing slash, a
      // trimmed model), so they read as saved; the key field empties, as a
      // kept key is never shown.
      const kept = modelChoice();
      setBaseUrl(kept.baseUrl);
      setModel(kept.model);
      setApiKey('');
    });

  return (
    <Section
      footer={
        saving.error ??
        'What you say to the Assistant with the draft and your calendar and list names, find a time’s sentences, your questions and the text you share are sent to this server. Large models read it best. A server outside your network needs an https address.'
      }
      header="Server"
    >
      <FieldRow
        accessibilityLabel={kind === 'ollama' ? 'Ollama URL' : 'Endpoint URL, up to /v1'}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onChangeText={editUrl}
        placeholder={SERVED_DEFAULTS[kind].baseUrl}
        testID="model-url"
        value={baseUrl}
      />
      <FieldRow
        accessibilityLabel="Model"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setModel}
        placeholder={kind === 'ollama' ? 'Model, such as gemma3' : 'Model, as the server names it'}
        testID="model-name"
        value={model}
      />
      {kind === 'openai' ? (
        <FieldRow
          accessibilityLabel="API key"
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={editKey}
          placeholder={
            choice.hasApiKey ? 'API key: leave empty to keep it' : 'API key, if the server asks'
          }
          secureTextEntry
          testID="model-key"
          value={apiKey}
        />
      ) : null}
      <ActionRow
        disabled={baseUrl === '' || probe.kind === 'probing'}
        onPress={() => void test()}
        subtitle={
          probe.kind === 'idle'
            ? undefined
            : probe.kind === 'probing'
              ? 'Checking…'
              : probeLine(probe.result)
        }
        subtitleTestID="model-test-result"
        testID="model-test"
        title="Test"
      />
      <ActionRow
        disabled={!dirty || baseUrl === '' || saving.busy}
        onPress={save}
        subtitle={saving.state.kind === 'done' && !dirty ? 'Saved' : undefined}
        testID="model-save"
        title="Save"
      />
    </Section>
  );
}

/**
 * Settings › Assistant › Reads With: the model the Assistant asks for
 * all its jobs — its own, on this iPhone (the phrases model below), or a
 * server: Ollama or any OpenAI-compatible endpoint. The kind applies at
 * once; the server's fields are saved together, after a test if wanted.
 */
export function ModelChoiceSection() {
  const choice = useModelChoice();
  const choosing = useAction();
  return (
    <>
      <Section footer={choosing.error ?? undefined} header="Reads With">
        {KINDS.map((option) => (
          <CheckRow
            checked={choice.kind === option.kind}
            key={option.kind}
            onPress={() => void choosing.run(() => setModelChoice({ kind: option.kind }))}
            testID={`model-kind-${option.kind}`}
            title={option.title}
          />
        ))}
      </Section>
      {choice.kind === 'own' ? null : (
        // Another kind: the fields start from its defaults.
        <ServerFields choice={choice} key={choice.kind} kind={choice.kind} />
      )}
    </>
  );
}
