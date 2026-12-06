import { strictSchema, withoutNulls } from './strictSchema.ts';

/**
 * What the app sends a model served over HTTP, on either route, and how
 * it reads the answer. Pure, so the model bench sends the same request
 * (`e2e/bench/providers.ts`).
 *
 * Both routes ask for the strict schema: every property required, an
 * optional one nullable (`strictSchema`). The nulls come back out before
 * a caller sees the answer, so it gets what the schema it passed allows.
 * A grammar that may leave a field out lets a model stop at the title;
 * one that has it write each field, null or not, makes it consider each.
 *
 * Both ask with thinking off: the answer is a few short fields, and a
 * model that reasons first takes seconds where it otherwise takes under
 * one. Find a time is the exception (`think` on `generateJson`): asked
 * without the switch, as the model defaults, it reads nearly twice as
 * many sentences right. The measurement: `docs/decisions.md` → AI, "A
 * served model is asked without thinking, for every field".
 */

/** The context a served model is asked to keep (Ollama's `num_ctx`); capture sizes its text by it. */
export const SERVED_CONTEXT_TOKENS = 16_384;
/** Ollama keeps the model loaded this long after a call, so a thread's turns do not each reload it. */
const KEEP_ALIVE = '10m';

/**
 * Ollama's own chat request: the schema as `format` (a grammar), the
 * context per call. `think: false` is refused by no model: Ollama turns
 * down only `true` for a model that cannot think, and a model that can
 * thinks unless told not to. A model that answers it with no text
 * (gpt-oss under a schema, on some releases) is asked without it
 * (`thinkingSwitch: false`): thinking as the model defaults.
 */
export const ollamaChatRequest = (
  model: string,
  schema: unknown,
  prompt: string,
  { thinkingSwitch = true }: { readonly thinkingSwitch?: boolean } = {},
) => ({
  format: strictSchema(schema),
  keep_alive: KEEP_ALIVE,
  messages: [{ content: prompt, role: 'user' }],
  model,
  options: { num_ctx: SERVED_CONTEXT_TOKENS, temperature: 0 },
  stream: false,
  ...(thinkingSwitch ? { think: false } : {}),
});

/**
 * An OpenAI-compatible chat request with strict structured outputs.
 * `reasoning_effort: "none"` switches thinking off on Ollama's `/v1`,
 * llama-server and vLLM. LM Studio documents no such field; its users
 * report that it takes it and goes by its own setting. A server that
 * refuses it (a hosted model that cannot reason) or answers it with no
 * text is asked without it (`thinkingSwitch: false`).
 */
export const openAiChatRequest = (
  model: string,
  schema: unknown,
  prompt: string,
  { thinkingSwitch = true }: { readonly thinkingSwitch?: boolean } = {},
) => ({
  messages: [{ content: prompt, role: 'user' }],
  model,
  ...(thinkingSwitch ? { reasoning_effort: 'none' } : {}),
  response_format: {
    json_schema: { name: 'answer', schema: strictSchema(schema), strict: true },
    type: 'json_schema',
  },
  temperature: 0,
});

/** The answer as a caller reads it: the JSON without the nulls the strict schema had the model write. */
export const servedAnswer = (content: string): unknown => withoutNulls(JSON.parse(content));
