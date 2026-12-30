import {
  availableItemKinds,
  type CalendarInfo,
  defaultTodoList,
  type EventToTaskPreview,
  ITEM_KINDS,
  type ItemKind,
  type PreviewEventToTaskParams,
  type RecurringScope,
  seriesConvertsAt,
  type TaskListInfo,
  type TaskProvider,
  todoKindOf,
  type TodoKind,
} from '@calendar/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorConfirm, useEventEditorModel } from './editorModel.ts';
import {
  type EditorMode,
  type EditorSourceKind,
  type LastCarry,
  newestSwitch,
  switchEditorMode,
} from './editorSwitch.ts';
import { useLatest } from './latest.ts';
import { convertQuickAddItem, type QuickAddItem } from './quickAddItem.ts';
import { getLastUsedTaskListKey, type useTaskEditorModel } from './taskEditorModel.ts';

/**
 * The to-do kind a phrase understood as a to-do lands on when the editor
 * is on the event form: the kind of the list a new to-do would open in.
 */
export const defaultTodoKind = (taskLists: ReadonlyArray<TaskListInfo>): TodoKind =>
  todoKindOf(
    defaultTodoList(taskLists, { lastUsedKey: getLastUsedTaskListKey() })?.provider ?? 'google',
  );

/** The editor's heading, as words: the shell capitalizes the noun its own way. */
export const editorTitle = ({
  kind,
  sourceKind,
  sourceProvider,
}: {
  readonly kind: ItemKind;
  readonly sourceKind: EditorSourceKind;
  /** An existing to-do's provider: its own kind. */
  readonly sourceProvider?: TaskProvider | undefined;
}): { readonly noun: ItemKind; readonly verb: 'Convert to' | 'Edit' | 'Move to' | 'New' } => {
  if (sourceKind === 'new' || sourceKind === 'birthday') {
    return { noun: kind, verb: 'New' };
  }
  if (sourceKind === 'event') {
    return kind === 'event' ? { noun: 'event', verb: 'Edit' } : { noun: kind, verb: 'Convert to' };
  }
  const own = todoKindOf(sourceProvider ?? 'google');
  if (kind === 'event') {
    return { noun: 'event', verb: 'Convert to' };
  }
  return kind === own ? { noun: own, verb: 'Edit' } : { noun: kind, verb: 'Move to' };
};

/**
 * The Event | Task | Reminder control behind both shells' editors: which
 * kinds are on offer, which one the form shows, the switch between them
 * (`switchEditorMode`), and the quick-add field's apply. The event model
 * and the task model stay mounted side by side; `kind` reads the task
 * model's provider, so a Reminders list means Reminder.
 */
export const useEditorKinds = ({
  calendars,
  confirm,
  eventModel,
  initialKind,
  previewEventToTask,
  sourceKind,
  taskLists,
  taskModel,
  timeZone,
}: {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly confirm: EditorConfirm;
  readonly eventModel: ReturnType<typeof useEventEditorModel>;
  /**
   * The kind to open on. For a new item the task model's seed decides the
   * list (and so task vs. reminder); for an existing event a to-do kind
   * means Convert: the editor starts as the event and switches at once,
   * which carries the fields over and asks about a loss. A series converts
   * at the scope the event model opened in (its seed's `initialScope`).
   */
  readonly initialKind?: ItemKind | undefined;
  readonly previewEventToTask: (params: PreviewEventToTaskParams) => Promise<EventToTaskPreview>;
  readonly sourceKind: EditorSourceKind;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  readonly taskModel: ReturnType<typeof useTaskEditorModel>;
  readonly timeZone: string;
}) => {
  const convertOnOpen =
    initialKind !== undefined && initialKind !== 'event' && sourceKind === 'event';
  const [mode, setMode] = useState<EditorMode>(() =>
    sourceKind === 'task' ||
    (sourceKind === 'new' && initialKind !== undefined && initialKind !== 'event')
      ? 'todo'
      : 'event',
  );
  const kind: ItemKind = mode === 'event' ? 'event' : todoKindOf(taskModel.provider);
  // What a new item can be — and what this item is, whatever its list
  // or calendar can take now.
  const offered = availableItemKinds({ calendars, taskLists });
  const available = ITEM_KINDS.filter((option) => option === kind || offered.includes(option));

  const latest = useLatest({ eventModel, taskModel });
  const carry = useRef<LastCarry>(null);
  const [switches] = useState(newestSwitch);
  const [preview, setPreview] = useState<
    | { kind: 'idle' | 'checking' }
    | { at: RecurringScope; kind: 'failed'; message: string; next: TodoKind; scope: RecurringScope }
  >({ kind: 'idle' });
  const switchTo = useCallback(
    (next: ItemKind, requested?: RecurringScope): Promise<boolean> => {
      const scope = requested ?? eventModel.scope;
      const replace =
        mode === 'todo' && requested !== undefined && requested !== taskModel.convertScope;
      const checkingEvent =
        sourceKind === 'event' && next !== 'event' && (mode === 'event' || replace);
      setPreview({ kind: checkingEvent ? 'checking' : 'idle' });
      return switches.ask(
        { next, scope, shown: kind, shownScope: replace ? taskModel.convertScope : undefined },
        async (stands) => {
          let previewError: string | undefined;
          const switched = await switchEditorMode({
            carry,
            confirm,
            eventModel:
              requested === undefined
                ? eventModel
                : {
                    ...eventModel,
                    scope,
                    showError: replace ? taskModel.showError : eventModel.showError,
                  },
            from: replace ? 'event' : mode,
            latest: () => latest.current,
            next,
            onPreviewFailure: (message) => {
              previewError = message;
            },
            previewEventToTask,
            replacing: replace,
            sourceKind,
            stands,
            taskModel,
            timeZone,
          });
          if (!stands()) {
            return false;
          }
          setPreview(
            previewError && checkingEvent
              ? { at: eventModel.scope, kind: 'failed', message: previewError, next, scope }
              : { kind: 'idle' },
          );
          if (switched) {
            if (requested !== undefined) {
              eventModel.setScope(requested);
            }
            setMode(next === 'event' ? 'event' : 'todo');
          }
          return switched;
        },
      );
    },
    [
      confirm,
      eventModel,
      kind,
      latest,
      mode,
      previewEventToTask,
      sourceKind,
      switches,
      taskModel,
      timeZone,
    ],
  );

  // A series converts as a whole or one occurrence at a time
  // (`seriesConvertsAt`): at "This and following" an edit stays an event.
  // The detail views seed the scope Convert was pressed at.
  const convertBlocked =
    sourceKind === 'event' &&
    eventModel.isRecurring &&
    eventModel.existing !== undefined &&
    !seriesConvertsAt(eventModel.existing, eventModel.scope);
  const converted = useRef(false);
  useEffect(() => {
    if (convertOnOpen && !converted.current && !convertBlocked && initialKind !== undefined) {
      converted.current = true;
      void switchTo(initialKind);
    }
  }, [convertBlocked, convertOnOpen, initialKind, switchTo]);

  /**
   * The kind a to-do the form takes now lands as (`apply`): the form's own
   * in its to-do mode, else the kind a new to-do opens in, where the
   * control offers it — else the kind the form shows, an event.
   */
  const todoLanding = (): ItemKind => {
    const wanted = mode === 'todo' ? kind : defaultTodoKind(taskModel.offeredLists);
    return available.includes(wanted) ? wanted : kind;
  };

  /**
   * A parsed phrase (or a picked slot) fills the form. A phrase read as
   * the other kind switches the editor first — a to-do lands on the kind
   * a new to-do would open in — with the switch's own question about a
   * loss; declined, or with that kind unavailable, the phrase is read as
   * the kind the editor shows. Returns the item as the form took it: at
   * once when the kind stays, so a caller in a layout effect has it on
   * screen with whatever brought it; once the switch has settled when
   * the kind changes.
   */
  const apply = (item: QuickAddItem): Promise<QuickAddItem> | QuickAddItem => {
    const target =
      item.kind === 'event' ? (available.includes('event') ? 'event' : kind) : todoLanding();
    const fill = (into: ItemKind): QuickAddItem => {
      const read = convertQuickAddItem(item, into === 'event' ? 'event' : 'task');
      if (read.kind === 'event') {
        if (sourceKind === 'new') {
          // The phrase's day is one said, whatever the to-do form held.
          carry.current = null;
        }
        eventModel.applyPrefill(read.prefill);
      } else {
        taskModel.applyPrefill(read.prefill);
      }
      return read;
    };
    return target === kind
      ? fill(kind)
      : switchTo(target).then((switched) => fill(switched ? target : kind));
  };

  /**
   * Another of a thread's drafts takes the form: it shows as the kind it
   * is — a to-do as the kind of the list the task model has, which the
   * caller has set to the draft's — and nothing is carried over from the
   * draft that left, nor asked: no switch happens, one still on its way
   * does not land, and each draft keeps its own fields. A kind nothing
   * here can hold is read as one something can. Returns the item as the form took it.
   */
  const show = (item: QuickAddItem, restored: LastCarry = null): QuickAddItem => {
    const canEvent = offered.includes('event');
    const canTodo = offered.some((option) => option !== 'event');
    const asEvent = item.kind === 'event' ? canEvent || !canTodo : !canTodo && canEvent;
    const read = convertQuickAddItem(item, asEvent ? 'event' : 'task');
    carry.current = read.kind === 'task' ? restored : null;
    switches.drop();
    setPreview({ kind: 'idle' });
    setMode(read.kind === 'event' ? 'event' : 'todo');
    if (read.kind === 'event') {
      eventModel.applyPrefill(read.prefill);
    } else {
      taskModel.applyPrefill(read.prefill);
    }
    return read;
  };

  const formError = mode === 'todo' ? taskModel.error : eventModel.error;
  return {
    apply,
    /** The kinds the control offers, in its order; one entry means no control. */
    available,
    checking: preview.kind === 'checking',
    /** At "This and following" the Mac disables conversion and iOS asks which events to replace. */
    convertBlocked,
    kind,
    lastCarry: () => carry.current,
    mode,
    /** The caller retries through the same edit and history path as a fresh switch. */
    retryPreview:
      preview.kind === 'failed' && preview.at === eventModel.scope && preview.message === formError
        ? preview
        : undefined,
    show,
    switchTo,
    todoLanding,
  };
};
