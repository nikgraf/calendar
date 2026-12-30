import {
  type BackendClient,
  type ConvertEventToTaskParams,
  type PreviewEventToTaskParams,
  TaskListInfo,
  TaskRecord,
  Temporal,
} from '@calendar/core';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { accounts, calendars, occurrence, TIME_ZONE, weekly } from './testing/eventEditor.ts';
import { NO_CONVERT_LOSS } from './testing/taskEditor.ts';

// The hook is called without a renderer: what its state and refs hold
// outlives a call (by the order of the calls). Run effects after each render.
const react = vi.hoisted(() => ({ cells: [] as Array<unknown>, next: 0 }));
const layout: Array<() => void> = [];
const effects: Array<() => void> = [];
const schedule =
  (queue: Array<() => void>) => (effect: () => void, deps?: ReadonlyArray<unknown>) => {
    const at = cell(() => undefined);
    const previous = react.cells[at];
    if (!deps || !Array.isArray(previous) || deps.some((d, i) => !Object.is(d, previous[i]))) {
      react.cells[at] = deps;
      queue.push(effect);
    }
  };
const completeTask = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const rule = { freq: 'weekly', interval: 1 } as const;
const previewEventToTask = vi.fn(async (p: PreviewEventToTaskParams) => ({
  carriedRecurrence: p.occurrence ? undefined : rule,
  loss: NO_CONVERT_LOSS,
}));
const convertEventToTask = vi
  .fn<(_input: ConvertEventToTaskParams) => Promise<void>>()
  .mockResolvedValue(undefined);
/** The place of the next thing kept, made on the first call. */
const cell = (initial: () => unknown): number => {
  const at = react.next++;
  if (!(at in react.cells)) {
    react.cells[at] = initial();
  }
  return at;
};
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: <T>(callback: T) => callback,
  useEffect: (...args: Parameters<ReturnType<typeof schedule>>) => schedule(effects)(...args),
  useEffectEvent: <T>(callback: T) => callback,
  useLayoutEffect: (...args: Parameters<ReturnType<typeof schedule>>) => schedule(layout)(...args),
  useMemo: <T>(make: () => T) => make(),
  useReducer: <State, Action>(
    reduce: (state: State, action: Action) => State,
    argument: unknown,
    open: (argument: unknown) => State,
  ) => {
    const at = cell(() => open(argument));
    return [
      react.cells[at],
      (action: Action) => {
        react.cells[at] = reduce(react.cells[at] as State, action);
      },
    ];
  },
  useRef: (current: unknown) => react.cells[cell(() => ({ current }))],
  useState: (initial: unknown) => {
    const at = cell(() => (typeof initial === 'function' ? initial() : initial));
    return [
      react.cells[at],
      (next: unknown) => {
        react.cells[at] = typeof next === 'function' ? next(react.cells[at]) : next;
      },
    ];
  },
}));
vi.mock('./hooks.ts', () => ({
  useAccounts: () => accounts,
  useBackendMutations: () => ({ completeTask, convertEventToTask, previewEventToTask }),
  useEventMaster: () => weekly(),
  useLocationGeo: () => ({ geo: null, loading: false }),
  useNewEventSettings: () => null,
  useTaskReadOnlyLookup: () => () => false,
  useToday: () => Temporal.PlainDate.from('2026-12-27'),
}));
vi.mock('./draftAtoms.ts', () => ({
  useDraftFocusRequest: () => null,
  useRevealDraftDay: () => () => {},
  useSetDraftPreviews: () => () => {},
}));
vi.mock('./createdItem.ts', () => ({ useRevealCreatedItem: () => () => {} }));

const { useThreadEditor } = await import('./threadEditor.ts');

const task = TaskRecord.make({
  accountId: 'apple-reminders',
  id: 'reminder',
  listId: 'work',
  provider: 'apple',
  status: 'needsAction',
  title: 'Call Alex',
  updatedAt: 1,
});
const onClose = vi.fn();
const unread = () => Promise.reject(new Error('No phrase is read here.'));

/** The editor on the saved reminder. */
const instance = occurrence();
const Editor = (series = false) =>
  useThreadEditor({
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- nothing is asked of the backend here
    backend: {} as BackendClient,
    calendars,
    confirm: () => Promise.resolve(false),
    finder: unread,
    onClose,
    reader: { change: unread, first: unread },
    seed: {
      ...(series ? { event: instance } : {}),
      initialDate: Temporal.PlainDate.from('2026-12-27'),
    },
    sourceKind: series ? 'event' : 'task',
    ...(series ? {} : { task }),
    taskLists: [
      TaskListInfo.make({
        accountId: 'apple-reminders',
        id: 'work',
        isVisible: true,
        provider: 'apple',
        title: 'Work',
      }),
    ],
    timeZone: TIME_ZONE,
  });
const render = (series = false) => {
  react.next = 0;
  const editor = Editor(series);
  for (const effect of [...layout.splice(0), ...effects.splice(0)]) {
    effect();
  }
  return editor;
};
// The edit commits, the thread reads it and the form takes the step in.
const seriesEditor = () => {
  render(true);
  render(true);
  return render(true);
};

beforeEach(() => {
  react.cells = [];
  completeTask.mockClear();
  convertEventToTask.mockClear();
  previewEventToTask.mockClear();
  onClose.mockClear();
});

it.each(['instance', 'series'] as const)(
  'Use this restores which events a reminder replaces (%s)',
  async (scope) => {
    await seriesEditor().kinds.switchTo('reminder', scope);
    seriesEditor().taskModel.setTitle('Buy boots');
    await seriesEditor().kinds.switchTo('reminder', scope === 'series' ? 'instance' : 'series');
    seriesEditor().steps.back();
    seriesEditor().steps.use();
    const kept = seriesEditor();
    await kept.taskModel.save();
    const sent = convertEventToTask.mock.lastCall?.[0];
    expect(sent).toMatchObject({ draft: { title: 'Buy boots' }, eventId: 'weekly' });
    expect(sent?.occurrence).toEqual(
      scope === 'instance' ? { originalStartUtc: instance.originalStartUtc } : undefined,
    );
    expect(sent?.draft?.recurrence).toEqual(scope === 'series' ? rule : undefined);
    expect(kept.eventModel).toMatchObject({ scope, scopeChosen: true });
    expect(kept.taskModel.convertScope).toBe(scope);
  },
);

it('keeps reminder edits when changing Replace after stepping back and forward', async () => {
  await seriesEditor().kinds.switchTo('reminder', 'instance');
  seriesEditor().taskModel.setTitle('Buy boots');
  seriesEditor().steps.back();
  seriesEditor().steps.forward();
  await seriesEditor().kinds.switchTo('reminder', 'series');
  expect(seriesEditor().taskModel).toMatchObject({ repeat: 'weekly', title: 'Buy boots' });
});

it('distinguishes removing Repeat on purpose from an unsupported rule', async () => {
  seriesEditor().eventModel.setRepeat('none');
  await seriesEditor().kinds.switchTo('reminder', 'instance');
  expect(seriesEditor().kinds.retryPreview).toBeUndefined();
  await seriesEditor().kinds.switchTo('reminder', 'series');
  expect(seriesEditor().taskModel).toMatchObject({ repeat: 'none', unsupportedSeries: false });
});

it('records a successful retry and restores the unchosen scope on Undo', async () => {
  previewEventToTask.mockRejectedValueOnce(new Error('Offline'));
  await seriesEditor().kinds.switchTo('reminder', 'series');
  const { retryPreview, switchTo } = seriesEditor().kinds;
  expect(retryPreview).toMatchObject({ next: 'reminder', scope: 'series' });
  if (retryPreview) {
    await switchTo(retryPreview.next, retryPreview.scope);
  }
  const editor = seriesEditor();
  expect(editor.steps.at).toBe(1);
  expect(editor.focusedDraft?.item.kind).toBe('task');
  editor.steps.back();
  expect(seriesEditor().eventModel).toMatchObject({ scope: 'instance', scopeChosen: false });
});

it('drops Retry when the person chooses a different scope on the event', async () => {
  previewEventToTask.mockRejectedValueOnce(new Error('Offline'));
  await seriesEditor().kinds.switchTo('reminder', 'instance');
  seriesEditor().eventModel.setScope('series');
  expect(seriesEditor().kinds.retryPreview).toBeUndefined();
});

it.each(['event', 'reminder'])(
  'drops conversion Retry when Save reports a different %s error',
  async (kind) => {
    if (kind === 'reminder') {
      await seriesEditor().kinds.switchTo('reminder', 'instance');
    }
    previewEventToTask.mockRejectedValueOnce(new Error('Offline'));
    await seriesEditor().kinds.switchTo('reminder', 'series');
    expect(seriesEditor().kinds.retryPreview).toMatchObject({ scope: 'series' });
    const form = () => (kind === 'event' ? seriesEditor().eventModel : seriesEditor().taskModel);
    form().setTitle('');
    await form().save();
    expect(form().error).toMatch(/title/iu);
    expect(seriesEditor().kinds.retryPreview).toBeUndefined();
    expect(convertEventToTask).not.toHaveBeenCalled();
  },
);

it('keeps the previous scope as a step even when neither reminder repeats', async () => {
  await seriesEditor().kinds.switchTo('reminder', 'series');
  seriesEditor().taskModel.setRepeat('none');
  await seriesEditor().kinds.switchTo('reminder', 'instance');
  seriesEditor().steps.back();
  expect(seriesEditor().taskModel).toMatchObject({ convertScope: 'series', repeat: 'none' });
});

// A notification tapped with the question up takes the editor's place, and
// asks first only while the editor says it holds something.
it('still holds an edit while Mark as Done asks about it, until the answer is yes', async () => {
  render();
  expect(render().unsaved).toBe(false);
  render().taskModel.setTitle('Call Alex at noon');
  expect(render().unsaved).toBe(true);

  let answer: ((yes: boolean) => void) | undefined;
  const asked = render().taskModel.toggleCompletion?.(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  expect(render()).toMatchObject({ unsaved: true, writing: false });
  answer?.(false);
  await asked;
  expect(render()).toMatchObject({ unsaved: true, writing: false });
  expect(completeTask).not.toHaveBeenCalled();

  let written: (() => void) | undefined;
  completeTask.mockReturnValueOnce(
    new Promise((resolve) => {
      written = resolve;
    }),
  );
  const done = render().taskModel.toggleCompletion?.(() => Promise.resolve(true));
  await vi.waitFor(() => expect(completeTask).toHaveBeenCalledOnce());
  // Agreed to: it lands whether the editor stays or not.
  expect(render()).toMatchObject({ unsaved: false, writing: true });
  written?.();
  await done;
  expect(onClose).toHaveBeenCalledOnce();
});
