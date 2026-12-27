import { lessonDemoModel, tunedJobs } from '@calendar/ai';
import { type AskActOpening, useAskThread } from '@calendar/app-state';
import { type CalendarInfo, LESSON_ASK_QUESTION, type TaskListInfo } from '@calendar/core';
import { type ComponentProps, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useAssistant } from '../../ai/assistantModel.ts';
import { backend } from '../../backend.ts';
import { AskPanel } from './AskPanel.tsx';
import { SearchPanel } from './SearchPanel.tsx';

/** The Ask lesson's answers, for its question before the model is here. */
const lessonJobs = tunedJobs(lessonDemoModel);

/**
 * Ask your calendar takes the search's place in its panel, from the Ask
 * row or ⌘↩ until Back or Escape. Its thread is kept by the app with the
 * search, so an answer's row opened and closed comes back to it; ⌘F is
 * the search again.
 */
export const useAskMode = ({
  calendars,
  onAct,
  taskLists,
  timeZone,
}: {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  /** Words that say what to do with an answer's entry: the editor to open for them, or false when none opened. */
  readonly onAct: (opening: AskActOpening) => boolean;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  readonly timeZone: string;
}) => {
  const assistant = useAssistant();
  const ready = assistant.status === 'ready';
  const thread = useAskThread({
    // The Ask lesson's question has an answer before the model answers. Any
    // other gets the model's own reason why not, not the demo's.
    ask: (input) =>
      (!ready && input.question === LESSON_ASK_QUESTION ? lessonJobs : assistant.jobs).ask(input),
    backend,
    calendars,
    onAct,
    taskLists,
    timeZone,
  });
  const [asking, setAsking] = useState(false);
  // The Ask row's words while the model is not ready (its state not in
  // yet, or the notice's download on its way): asked once it is.
  const [waiting, setWaiting] = useState<{ readonly question: string } | null>(null);
  const asked = useRef<{ readonly question: string } | null>(null);
  const askWaiting = useEffectEvent(() => {
    if (ready && waiting !== null && asked.current !== waiting) {
      asked.current = waiting;
      void thread.start(waiting.question);
    }
  });
  useEffect(() => askWaiting(), [ready, waiting]);
  return {
    asking,
    /**
     * Back to the search. The question on its way goes with the thread,
     * which nothing shows again (the next Ask row starts a new one): words
     * that open an editor would otherwise open it over the search.
     */
    leave: () => {
      setAsking(false);
      setWaiting(null);
      thread.drop();
    },
    /** The Ask row's words, or the lesson's question: a new thread. */
    start: (question: string) => {
      setAsking(true);
      // The lesson's question has its demo's answer without the model.
      if (ready || question === LESSON_ASK_QUESTION) {
        setWaiting(null);
        void thread.start(question);
      } else {
        setWaiting({ question });
      }
    },
    thread,
  };
};

/** The search's panel, or Ask your calendar in its place. */
export function SearchOrAsk({
  ask,
  lesson,
  onFocusSearch,
  onLessonEnd,
  ...search
}: Omit<ComponentProps<typeof SearchPanel>, 'onAsk'> & {
  ask: ReturnType<typeof useAskMode>;
  /** Opened as the Ask lesson, numbered per opening. */
  lesson: number | undefined;
  /** Back to the search: its field takes focus. */
  onFocusSearch: () => void;
  onLessonEnd: () => void;
}) {
  const back = () => {
    ask.leave();
    onFocusSearch();
  };
  return ask.asking ? (
    <AskPanel
      calendars={search.calendars}
      lesson={lesson}
      names={search.field.names}
      onBack={back}
      onClose={search.onClose}
      onLessonEnd={onLessonEnd}
      onOpenEvent={search.onOpenEvent}
      onOpenTask={search.onOpenTask}
      onShowInSearch={(query) => {
        search.field.showQuery(query);
        back();
      }}
      taskLists={search.taskLists}
      thread={ask.thread}
      timeZone={search.timeZone}
    />
  ) : (
    <SearchPanel
      {...search}
      onAsk={(question) => {
        // Back from the Ask lesson the panel is still the lesson's: a
        // question of the person's own is not.
        onLessonEnd();
        ask.start(question);
      }}
    />
  );
}
