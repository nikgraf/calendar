import { describe, expect, it } from 'vite-plus/test';
import { type AgentErrorJson, agentErrorFromJson, toAgentError } from './errors.ts';

describe('agentErrorFromJson', () => {
  it('keeps a stored code this build does not know as a failure with its text', () => {
    // A row a newer build wrote: the store checks only that the code is a string.
    const stored = {
      code: 'Later',
      message: 'Something new went wrong.',
    } as unknown as AgentErrorJson;
    const error = agentErrorFromJson(stored);
    expect(error._tag).toBe('Failed');
    expect(error.message).toBe('Something new went wrong.');
  });
});

describe('toAgentError', () => {
  it('reads a provider refusal that arrives as a plain object', () => {
    const error = toAgentError({
      _tag: 'UnsupportedForProviderError',
      field: 'priority',
      provider: 'google',
    });
    expect(error).toMatchObject({ _tag: 'Unsupported', field: 'priority', provider: 'google' });
  });

  it("keeps a plain failure's message, and spells one without it out", () => {
    expect(toAgentError({ _tag: 'Quota', message: 'over the limit' })).toMatchObject({
      _tag: 'Failed',
      message: 'over the limit',
      tag: 'Quota',
    });
    expect(toAgentError({ _tag: 'Quota', status: 403 })).toMatchObject({
      _tag: 'Failed',
      message: '{"_tag":"Quota","status":403}',
      tag: 'Quota',
    });
  });
});
