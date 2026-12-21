import { describe, expect, it } from 'vite-plus/test';
import { codexHandler, withCodexHook } from './agentTooling.ts';

const HOOK = '/home/someone/.codex/effect-diagnostics/hook.ts';

describe('withCodexHook', () => {
  it('starts a hooks.json with the hook after apply_patch', () => {
    expect(withCodexHook(undefined, HOOK)).toEqual({
      hooks: { PostToolUse: [{ hooks: [codexHandler(HOOK)], matcher: '^apply_patch$' }] },
    });
  });

  it('keeps every other event, group and field as it was', () => {
    const existing = {
      description: 'mine',
      hooks: {
        PostToolUse: [{ hooks: [{ command: 'lint.sh', type: 'command' }], matcher: '^Bash$' }],
        SessionStart: [{ hooks: [{ command: 'hello.sh', type: 'command' }] }],
      },
    };
    expect(withCodexHook(existing, HOOK)).toEqual({
      description: 'mine',
      hooks: {
        PostToolUse: [
          { hooks: [{ command: 'lint.sh', type: 'command' }], matcher: '^Bash$' },
          { hooks: [codexHandler(HOOK)], matcher: '^apply_patch$' },
        ],
        SessionStart: [{ hooks: [{ command: 'hello.sh', type: 'command' }] }],
      },
    });
  });

  it('preserves commands that only mention the hook path', () => {
    const other = {
      hooks: [{ command: `node "${HOOK}.backup"`, type: 'command' }],
      matcher: '^Bash$',
    };
    expect(withCodexHook({ hooks: { PostToolUse: [other] } }, HOOK)).toEqual({
      hooks: { PostToolUse: [other, { hooks: [codexHandler(HOOK)], matcher: '^apply_patch$' }] },
    });
  });

  it('changes nothing on a second install', () => {
    const once = withCodexHook(undefined, HOOK);
    expect(withCodexHook(once, HOOK)).toBe(once);
  });

  it('brings an older install of the hook up to date and keeps its neighbours', () => {
    const older = {
      hooks: {
        PostToolUse: [
          {
            hooks: [
              { command: 'lint.sh', type: 'command' },
              { command: `node "${HOOK}"`, timeout: 60, type: 'command' },
            ],
            matcher: '^apply_patch$',
          },
        ],
      },
    };
    expect(withCodexHook(older, HOOK)).toEqual({
      hooks: {
        PostToolUse: [
          {
            hooks: [{ command: 'lint.sh', type: 'command' }, codexHandler(HOOK)],
            matcher: '^apply_patch$',
          },
        ],
      },
    });
  });

  it('quotes the path, so a folder with a space still runs', () => {
    expect(codexHandler('/Users/a b/hook.ts').command).toBe('node "/Users/a b/hook.ts"');
  });
});
