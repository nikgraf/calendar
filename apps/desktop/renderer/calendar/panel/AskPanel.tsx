import {
  type AskThreadTurn,
  type useAskThread,
  useMarkLesson,
  useQuickAddModel,
} from '@calendar/app-state';
import {
  type CalendarInfo,
  type EventRecord,
  makeColorLookup,
  queryTerms,
  type SearchBestHit,
  type SearchNames,
  type SearchQuery,
  searchQuerySentence,
  type TaskListInfo,
  type TaskRecord,
} from '@calendar/core';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from 'react';
import { assistantStatusOf, useAssistantModelState } from '../../ai/assistantModel.ts';
import { desktopSpeech } from '../../ai/desktopSpeech.ts';
import { LessonBanner } from '../../onboarding/LessonBanner.tsx';
import { TEXT_LINK_CLASS } from '../../ui/buttonStyles.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { ArrowUpIcon, ChevronLeftIcon, MicIcon, SpinnerIcon, XIcon } from '../../ui/icons.tsx';
import { AssistantModelNotice } from '../assistant/AssistantModelNotice.tsx';
import { EventResultRow, ROW_CLASS, TaskResultRow } from './SearchRows.tsx';

/** What was asked, as the thread shows it: on the right, in the ink of an action. */
const ASKED =
  'ml-6 max-w-full self-end rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-sm break-words text-on-primary select-text';

const ROW_BUTTON = { className: ROW_CLASS };

/** A row an answer stands on, or the entry an act was about: it opens as a search result does. */
function AnswerRow({
  colorOf,
  lists,
  marks,
  onOpenEvent,
  onOpenTask,
  row,
  timeZone,
  today,
}: {
  colorOf: (event: EventRecord) => string;
  lists: ReadonlyMap<string, TaskListInfo>;
  marks: ReturnType<typeof queryTerms>;
  onOpenEvent: (event: EventRecord) => void;
  onOpenTask: (task: TaskRecord) => void;
  row: SearchBestHit;
  timeZone: string;
  today: string;
}) {
  return row.kind === 'event' ? (
    <EventResultRow
      button={ROW_BUTTON}
      color={colorOf(row.hit.event)}
      hit={row.hit}
      marks={marks}
      onOpen={onOpenEvent}
      timeZone={timeZone}
      today={today}
    />
  ) : (
    <TaskResultRow
      button={ROW_BUTTON}
      list={lists.get(`${row.task.accountId}:${row.task.listId}`)}
      marks={marks}
      onOpen={onOpenTask}
      task={row.task}
      today={today}
    />
  );
}

const rowKey = (row: SearchBestHit): string =>
  row.kind === 'event'
    ? `${row.hit.event.accountId}:${row.hit.event.calendarId}:${row.hit.event.id}`
    : `${row.task.accountId}:${row.task.listId}:${row.task.id}`;

const NO_MARKS: ReturnType<typeof queryTerms> = [];

/**
 * One answered question: the sentence, the rows it stands on, and what
 * was looked for. An act ("plan another one next Friday") is answered
 * with what the editor opened on, and the entry it was about.
 */
function Answer({
  colorOf,
  lists,
  names,
  onOpenEvent,
  onOpenTask,
  onShowInSearch,
  timeZone,
  today,
  turn,
}: {
  colorOf: (event: EventRecord) => string;
  lists: ReadonlyMap<string, TaskListInfo>;
  names: SearchNames;
  onOpenEvent: (event: EventRecord) => void;
  onOpenTask: (task: TaskRecord) => void;
  onShowInSearch: (query: SearchQuery) => void;
  timeZone: string;
  today: string;
  turn: AskThreadTurn;
}) {
  const { outcome } = turn;
  if (outcome.kind === 'failed') {
    return (
      <p className="text-sm text-danger" data-testid="ask-failed">
        {outcome.reason}
      </p>
    );
  }
  if (outcome.kind === 'nothing') {
    return (
      <p className="text-sm text-ink-secondary" data-testid="ask-nothing">
        That asks your calendar nothing. Try “When did I last have lunch with Sarah?”
      </p>
    );
  }
  const open = { colorOf, lists, onOpenEvent, onOpenTask, timeZone, today };
  if (outcome.kind === 'acted') {
    return (
      <div className="flex flex-col gap-1" data-act={outcome.act} data-testid="ask-acted">
        <p className="text-sm text-ink select-text" data-testid="ask-sentence">
          {outcome.sentence}
        </p>
        <ul className="-mx-2">
          <AnswerRow {...open} marks={NO_MARKS} row={outcome.row} />
        </ul>
      </div>
    );
  }
  const marks = queryTerms(outcome.query);
  const lookedFor = searchQuerySentence(outcome.query, names);
  return (
    <div className="flex flex-col gap-1" data-testid="ask-answer">
      <p className="text-sm text-ink select-text" data-testid="ask-sentence">
        {outcome.sentence}
      </p>
      {outcome.result.rows.length > 0 ? (
        <ul className="-mx-2">
          {outcome.result.rows.map((row) => (
            <AnswerRow {...open} key={rowKey(row)} marks={marks} row={row} />
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-ink-secondary">
        Looked for:{' '}
        <button
          className={TEXT_LINK_CLASS}
          data-testid="ask-looked-for"
          onClick={() => onShowInSearch(outcome.query)}
          title="Open in Search"
          type="button"
        >
          {lookedFor === '' ? 'everything' : lookedFor}
        </button>
      </p>
    </div>
  );
}

/**
 * Ask your calendar, in the side panel's place of the search: a thread
 * of questions and their answers — a sentence the code writes, the rows
 * it stands on (each opens as a search result does), and what was looked
 * for, which opens in Search as words and tokens. A question is typed or
 * dictated; a follow-up reads the one before it, or says what to do with
 * what it found, which opens the editor (`useAskThread`'s `onAct`).
 * Without the Assistant's
 * model, its notice stands in the field's place. Escape and the back
 * button go back to the search.
 *
 * Opened as the Ask lesson, its banner heads the thread while the app
 * asks the lesson's question: a question of the person's own, a row
 * opened or "Looked for" taken ticks it as done; Skip, or leaving with
 * the banner up, as skipped.
 */
export function AskPanel({
  calendars,
  lesson,
  names,
  onBack,
  onClose,
  onLessonEnd,
  onOpenEvent,
  onOpenTask,
  onShowInSearch,
  taskLists,
  thread,
  timeZone,
}: {
  calendars: ReadonlyArray<CalendarInfo>;
  /** Opened as the Ask lesson, numbered per opening: its banner over the thread. */
  lesson?: number | undefined;
  names: SearchNames;
  onBack: () => void;
  onClose: () => void;
  /** The lesson's banner is done with: tried, or skipped. */
  onLessonEnd?: (() => void) | undefined;
  onOpenEvent: (event: EventRecord) => void;
  onOpenTask: (task: TaskRecord) => void;
  onShowInSearch: (query: SearchQuery) => void;
  taskLists: ReadonlyArray<TaskListInfo>;
  thread: ReturnType<typeof useAskThread>;
  timeZone: string;
}) {
  const modelState = useAssistantModelState();
  const ready = assistantStatusOf(modelState) === 'ready';
  const quick = useQuickAddModel({
    dropPhrase: thread.drop,
    // Hands-free waits for the question on its way, as typing does.
    hold: thread.pending !== null,
    onPhrase: thread.ask,
    speech: desktopSpeech,
  });
  const { endVoice, handsFree, heard, holding, micDown, micUp, phrase, setPhrase, submit } = quick;
  // The Ask row's question is on its way without the field: a follow-up
  // waits for it, as for the field's own, to read the turn before it.
  const busy = quick.busy || thread.pending !== null;
  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);
  const lists = useMemo(
    () => new Map(taskLists.map((list) => [`${list.accountId}:${list.id}`, list])),
    [taskLists],
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // The question on its way: sent, or still being said.
  const asking = thread.pending ?? quick.pending ?? null;

  const markLesson = useMarkLesson();
  const lessonEnded = useRef(false);
  const endLesson = (mark: 'done' | 'skipped') => {
    if (lesson !== undefined && !lessonEnded.current) {
      lessonEnded.current = true;
      void markLesson('search', mark);
      onLessonEnd?.();
    }
  };
  // The lesson asks one question; a second is the person's own.
  const asked = thread.turns.length + (thread.pending === null ? 0 : 1);
  const settleLesson = useEffectEvent(() => {
    if (lesson === undefined) {
      lessonEnded.current = false;
    } else if (asked > 1) {
      endLesson('done');
    }
  });
  useEffect(() => settleLesson(), [lesson, asked]);
  const leaveLesson = useEffectEvent(() => {
    if (lesson !== undefined && !lessonEnded.current) {
      void markLesson('search', 'skipped');
    }
  });
  useEffect(() => () => leaveLesson(), []);
  const openEvent = (event: EventRecord) => {
    endLesson('done');
    onOpenEvent(event);
  };
  const openTask = (task: TaskRecord) => {
    endLesson('done');
    onOpenTask(task);
  };
  const showInSearch = (query: SearchQuery) => {
    endLesson('done');
    onShowInSearch(query);
  };

  useEffect(() => {
    if (ready) {
      inputRef.current?.focus();
    }
  }, [ready]);
  // A question being asked shows at the end; its answer comes into view
  // from its start, the sentence above its rows, however many rows follow.
  useLayoutEffect(() => {
    const list = threadRef.current;
    if (!list) {
      return;
    }
    const last = [...list.querySelectorAll('[data-testid="ask-turn"]')].at(-1);
    if (asking !== null || !last) {
      list.scrollTop = list.scrollHeight;
      return;
    }
    list.scrollTop += last.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [thread.turns.length, asking]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="ask-panel"
      onKeyDown={(key) => {
        if (key.key === 'Escape') {
          // Answered here: the calendar's own Escape would close the search.
          key.preventDefault();
          key.stopPropagation();
          onBack();
        }
      }}
    >
      <div className="flex items-center gap-1 px-2 pt-3 pb-2">
        <IconButton data-testid="ask-back" label="Back to Search" onClick={onBack} size="sm">
          <ChevronLeftIcon size={14} />
        </IconButton>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Ask your calendar</h2>
        <IconButton data-testid="ask-close" label="Close" onClick={onClose} size="sm">
          <XIcon size={14} />
        </IconButton>
      </div>
      {lesson === undefined ? null : (
        <div className="px-3 pb-2">
          <LessonBanner id="search" onSkip={() => endLesson('skipped')} />
        </div>
      )}
      <div
        aria-busy={asking !== null}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3"
        data-testid="ask-thread"
        ref={threadRef}
      >
        {thread.turns.length === 0 && asking === null ? (
          <div className="py-2 text-sm text-ink-secondary" data-testid="ask-hint">
            <p>Ask about your events and to-dos:</p>
            <p className="mt-2 text-xs">“When did I last have lunch with Sarah?”</p>
            <p className="text-xs">“How often did I go swimming this year?”</p>
            <p className="text-xs">“What’s on next week?”</p>
          </div>
        ) : null}
        {thread.turns.map((turn, index) => (
          <div className="flex flex-col gap-2" data-testid="ask-turn" key={index}>
            <p className={ASKED}>{turn.question}</p>
            <Answer
              colorOf={colorOf}
              lists={lists}
              names={names}
              onOpenEvent={openEvent}
              onOpenTask={openTask}
              onShowInSearch={showInSearch}
              timeZone={timeZone}
              today={thread.today}
              turn={turn}
            />
          </div>
        ))}
        {asking === null ? null : (
          <div className="flex flex-col gap-2" data-testid="ask-pending">
            <p className={`${ASKED} opacity-70`}>{asking}</p>
            <p className="flex items-center gap-1.5 text-sm text-ink-secondary">
              <SpinnerIcon size={14} strokeWidth={2.25} /> Looking…
            </p>
          </div>
        )}
      </div>
      <div className="border-t border-hairline px-3 pt-2 pb-3">
        {ready || modelState === undefined ? (
          <div className="flex items-center gap-2">
            <input
              aria-label="Type a question"
              autoComplete="off"
              className="min-w-0 flex-1 rounded-full bg-fill px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-secondary focus-visible:ring-2 focus-visible:ring-focus"
              data-testid="ask-input"
              disabled={!ready}
              onChange={(input) => {
                // Typed into while dictating: the user took over.
                if (handsFree) {
                  endVoice();
                }
                setPhrase(input.target.value);
              }}
              onKeyDown={(key) => {
                if (key.key === 'Enter' && !key.nativeEvent.isComposing) {
                  key.preventDefault();
                  if (!busy) {
                    void submit();
                  }
                }
              }}
              placeholder="Type a question"
              readOnly={busy}
              ref={inputRef}
              spellCheck
              type="text"
              value={busy ? '' : phrase}
            />
            {phrase.trim() !== '' && !busy ? (
              <IconButton
                data-testid="ask-send"
                label="Ask"
                onClick={() => void submit()}
                size="sm"
              >
                <ArrowUpIcon size={14} />
              </IconButton>
            ) : null}
            {quick.voiceAvailable && ready ? (
              <button
                aria-label={handsFree ? 'Stop dictating' : 'Dictate'}
                aria-pressed={handsFree}
                className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-default disabled:opacity-40 ${
                  handsFree
                    ? 'bg-danger text-on-danger'
                    : 'bg-primary text-on-primary hover:bg-primary-hover'
                }`}
                data-holding={holding ? 'true' : undefined}
                data-testid="ask-mic"
                disabled={!handsFree && busy}
                onClick={quick.toggleVoice}
                onPointerCancel={micUp}
                onPointerDown={(pointer) => {
                  if (pointer.button !== 0 || pointer.currentTarget.disabled) {
                    return;
                  }
                  pointer.currentTarget.setPointerCapture(pointer.pointerId);
                  micDown();
                }}
                onPointerUp={micUp}
                title={handsFree ? 'Stop dictating — hold to talk' : 'Dictate — hold to talk'}
                type="button"
              >
                <MicIcon className={heard ? 'motion-safe:animate-pulse' : ''} size={16} />
              </button>
            ) : null}
          </div>
        ) : (
          <AssistantModelNotice state={modelState} />
        )}
        {quick.error ? (
          <p className="pt-1 text-xs text-danger" role="status">
            {quick.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
