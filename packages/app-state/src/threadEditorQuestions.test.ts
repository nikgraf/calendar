import { type BackendClient, TaskListInfo, TaskRecord, Temporal } from '@calendar/core';
import { beforeEach, expect, it, vi } from 'vite-plus/test';

// The hook is called without a renderer: what its state and refs hold
// outlives a call (by the order of the calls), and effects do not run.
const react = vi.hoisted(() => ({ cells: [] as Array<unknown>, next: 0 }));
const completeTask = vi.hoisted(() => vi.fn(() => Promise.resolve()));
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
  useEffect: () => {},
  useEffectEvent: <T>(callback: T) => callback,
  useLayoutEffect: () => {},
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
  useAccounts: () => [],
  useBackendMutations: () => ({ completeTask }),
  useEventMaster: () => ({ answered: true, loaded: true }),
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
const Editor = () =>
  useThreadEditor({
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- nothing is asked of the backend here
    backend: {} as BackendClient,
    calendars: [],
    confirm: () => Promise.resolve(false),
    finder: unread,
    onClose,
    reader: { change: unread, first: unread },
    seed: { initialDate: Temporal.PlainDate.from('2026-12-27') },
    sourceKind: 'task',
    task,
    taskLists: [
      TaskListInfo.make({
        accountId: 'apple-reminders',
        id: 'work',
        isVisible: true,
        provider: 'apple',
        title: 'Work',
      }),
    ],
    timeZone: 'UTC',
  });
const render = () => {
  react.next = 0;
  return Editor();
};

beforeEach(() => {
  react.cells = [];
  completeTask.mockClear();
  onClose.mockClear();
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
