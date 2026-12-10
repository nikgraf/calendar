/**
 * The user-level agent tooling `scripts/install-agent-tooling.ts` writes,
 * for sessions that start above the calendar checkouts (T3 starts Claude
 * Code and Codex in the workspace folder), where the repo's own plugin and
 * hook never load: what goes into each file, kept pure so the gate tests
 * it. docs/platform-notes.md → Lint and type checks says how the pieces fit.
 */
import { isRecord } from './isRecord.ts';

/** The Claude Code plugin's folder name under `~/.claude/skills/`. */
export const CLAUDE_PLUGIN = 'effect-language-service';

/** Claude Code's plugin manifest. */
export const claudePluginManifest = {
  description:
    "The calendar repo's Effect language server (scripts/effect-language-server.ts) for sessions that start above the checkouts, installed by scripts/install-agent-tooling.ts.",
  name: CLAUDE_PLUGIN,
  version: '0.1.0',
};

/** Claude Code's language server: the launcher, from the plugin's folder. */
export const claudeLspConfig = {
  'effect-tsgo': {
    args: ['${CLAUDE_PLUGIN_ROOT}/launch.ts'],
    command: 'node',
    extensionToLanguage: {
      '.cts': 'typescript',
      '.mts': 'typescript',
      '.ts': 'typescript',
      '.tsx': 'typescriptreact',
    },
    workspaceFolder: '${CLAUDE_PROJECT_DIR}',
  },
};

/** The hook's handler in Codex's `hooks.json`. */
export const codexHandler = (hookPath: string) => ({
  command: `node ${JSON.stringify(hookPath)}`,
  statusMessage: 'Checking types and Effect rules',
  timeout: 180,
  type: 'command',
});

const handlersOf = (group: unknown): ReadonlyArray<unknown> => {
  const hooks = isRecord(group) ? group['hooks'] : undefined;
  return Array.isArray(hooks) ? hooks : [];
};

const runsHook = (handler: unknown, hookPath: string) =>
  isRecord(handler) &&
  typeof handler['command'] === 'string' &&
  handler['command'].includes(hookPath);

/**
 * Codex's `hooks.json` with the hook after `apply_patch`, once: every
 * other event, group and handler stays as it was. A handler that runs the
 * same file is the hook, brought up to date with `codexHandler` (so a
 * second install of the same version changes nothing).
 */
export const withCodexHook = (existing: unknown, hookPath: string): Record<string, unknown> => {
  const document = isRecord(existing) ? existing : {};
  const events = isRecord(document['hooks']) ? document['hooks'] : {};
  const postToolUse: ReadonlyArray<unknown> = Array.isArray(events['PostToolUse'])
    ? events['PostToolUse']
    : [];
  const current = codexHandler(hookPath);
  const installed = postToolUse.some((group) =>
    handlersOf(group).some((handler) => runsHook(handler, hookPath)),
  );
  const updated = installed
    ? postToolUse.map((group) =>
        isRecord(group) && handlersOf(group).some((handler) => runsHook(handler, hookPath))
          ? {
              ...group,
              hooks: handlersOf(group).map((handler) =>
                runsHook(handler, hookPath) ? current : handler,
              ),
            }
          : group,
      )
    : [...postToolUse, { hooks: [current], matcher: '^apply_patch$' }];
  if (JSON.stringify(updated) === JSON.stringify(postToolUse)) {
    return document;
  }
  return { ...document, hooks: { ...events, PostToolUse: updated } };
};
