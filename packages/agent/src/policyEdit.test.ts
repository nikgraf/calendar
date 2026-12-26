import { describe, expect, it } from 'vite-plus/test';
import { calendarLevel, EMPTY_POLICY, taskListLevel } from './policy.ts';
import {
  CALENDAR_LEVELS,
  calendarOverride,
  cliExample,
  mcpConfigSnippet,
  offeredLevels,
  rebasePolicy,
  TASK_LIST_LEVELS,
  taskListOverride,
  withCalendarLevel,
  withTaskListLevel,
} from './policyEdit.ts';

const work = { accountId: 'a', calendarId: 'work' };
const inbox = { accountId: 'a', taskListId: 'inbox' };

describe('editing a grant', () => {
  it('sets, replaces and removes one calendar override without touching the rest', () => {
    const base = { ...EMPTY_POLICY, calendarDefault: 'read' as const, contacts: true };
    const granted = withCalendarLevel(base, work, 'write');
    expect(calendarOverride(granted, work)).toBe('write');
    expect(granted.contacts).toBe(true);

    const narrowed = withCalendarLevel(granted, work, 'none');
    expect(narrowed.calendars).toEqual([{ ...work, level: 'none' }]);
    // The same calendar id under another account is untouched.
    expect(calendarLevel(narrowed, { accountId: 'b', calendarId: 'work' })).toBe('read');

    const cleared = withCalendarLevel(narrowed, work, undefined);
    expect(cleared.calendars).toEqual([]);
    expect(calendarOverride(cleared, work)).toBeUndefined();
    expect(calendarLevel(cleared, work)).toBe('read');
  });

  it('does the same for task lists', () => {
    const granted = withTaskListLevel(EMPTY_POLICY, inbox, 'ask');
    expect(taskListOverride(granted, inbox)).toBe('ask');
    expect(taskListLevel(withTaskListLevel(granted, inbox, undefined), inbox)).toBe('none');
  });
});

describe('the levels offered', () => {
  it('leave writing out where the provider refuses it, bar a level given before', () => {
    expect(offeredLevels(CALENDAR_LEVELS, true, undefined)).toEqual(CALENDAR_LEVELS);
    expect(offeredLevels(CALENDAR_LEVELS, false, undefined)).toEqual(['none', 'freeBusy', 'read']);
    expect(offeredLevels(CALENDAR_LEVELS, false, 'write')).toEqual([
      'none',
      'freeBusy',
      'read',
      'write',
    ]);
    expect(offeredLevels(TASK_LIST_LEVELS, false, 'ask')).toEqual(['none', 'read', 'ask']);
  });
});

describe('an edit made from an older copy of the grant', () => {
  const trip = { accountId: 'a', calendarId: 'trip' };
  const old = { ...EMPTY_POLICY, calendarDefault: 'ask' as const };
  // What the store holds by now: an approval gave the agent its new calendar.
  const stored = withCalendarLevel(old, trip, 'write');

  it('keeps the grant it never saw, whatever it changed', () => {
    expect(rebasePolicy(old, { ...old, contacts: true }, stored)).toEqual({
      ...stored,
      contacts: true,
    });
    const work = withCalendarLevel(old, { accountId: 'a', calendarId: 'work' }, 'read');
    expect(rebasePolicy(old, work, stored).calendars).toEqual([
      { ...trip, level: 'write' },
      { accountId: 'a', calendarId: 'work', level: 'read' },
    ]);
    expect(rebasePolicy(old, withTaskListLevel(old, inbox, 'read'), stored)).toEqual(
      withTaskListLevel(stored, inbox, 'read'),
    );
  });

  it('takes what it changed, a removed override and a narrowed default included', () => {
    expect(rebasePolicy(stored, withCalendarLevel(stored, trip, undefined), stored)).toEqual(old);
    expect(rebasePolicy(old, { ...old, calendarDefault: 'none' }, stored)).toEqual({
      ...stored,
      calendarDefault: 'none',
    });
    const listed = withTaskListLevel(stored, inbox, 'ask');
    expect(rebasePolicy(listed, withTaskListLevel(listed, inbox, undefined), listed)).toEqual(
      stored,
    );
  });

  it('leaves alone what it did not change, even where the store moved on', () => {
    const guarded = { ...stored, guests: 'ask' as const, taskListDefault: 'read' as const };
    expect(rebasePolicy(old, old, guarded)).toEqual(guarded);
  });
});

describe('setup text for a new agent', () => {
  const packaged = {
    args: [],
    command: '/Applications/Solunivo.app/Contents/Resources/solunivo-cli',
    name: 'solunivo',
  };
  const dev = { args: ['/Users/n g/dist/cli.mjs'], command: 'node', name: 'solunivo-dev' };

  it('is the mcpServers entry with the token in env, never in args', () => {
    const config = JSON.parse(mcpConfigSnippet(packaged, 'sol_abc')) as {
      mcpServers: Record<string, { args: Array<string>; command: string; env: object }>;
    };
    expect(config.mcpServers).toEqual({
      solunivo: {
        args: ['mcp'],
        command: packaged.command,
        env: { SOLUNIVO_AGENT_TOKEN: 'sol_abc' },
      },
    });
  });

  it('names a dev build differently, so one agent can hold both entries', () => {
    const config = JSON.parse(mcpConfigSnippet(dev, 'sol_abc')) as {
      mcpServers: Record<string, { args: Array<string> }>;
    };
    expect(Object.keys(config.mcpServers)).toEqual(['solunivo-dev']);
    expect(config.mcpServers['solunivo-dev']?.args).toEqual(['/Users/n g/dist/cli.mjs', 'mcp']);
  });

  it('quotes a path with spaces in the shell example', () => {
    expect(cliExample(dev, 'sol_abc')).toBe(
      "SOLUNIVO_AGENT_TOKEN=sol_abc node '/Users/n g/dist/cli.mjs' list_calendars",
    );
  });
});
