import { describe, expect, it } from 'vite-plus/test';
import { type AgentErrorJson, agentErrorFromJson } from './errors.ts';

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
