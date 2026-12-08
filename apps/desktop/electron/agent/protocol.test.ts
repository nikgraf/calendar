import { describe, expect, it } from 'vite-plus/test';
import { agentSocketPath } from './protocol.ts';

describe('agentSocketPath', () => {
  it('keeps production, Beta and a dev build on different sockets', () => {
    expect(agentSocketPath({ env: {}, home: '/home/nik', variant: 'production' })).toBe(
      '/home/nik/.solunivo/run/agent.sock',
    );
    expect(agentSocketPath({ env: {}, home: '/home/nik', variant: 'beta' })).toBe(
      '/home/nik/.solunivo/run/agent-beta.sock',
    );
    expect(agentSocketPath({ env: {}, home: '/home/nik', variant: 'dev' })).toBe(
      '/home/nik/.solunivo/run/agent-dev.sock',
    );
  });

  it('lets CALENDAR_AGENT_SOCKET override all of them', () => {
    const env = { CALENDAR_AGENT_SOCKET: '/tmp/profile/agent.sock' };
    for (const variant of ['beta', 'dev', 'production'] as const) {
      expect(agentSocketPath({ env, home: '/home/nik', variant })).toBe('/tmp/profile/agent.sock');
    }
  });
});
