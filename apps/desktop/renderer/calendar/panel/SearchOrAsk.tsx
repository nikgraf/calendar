import { lessonDemoModel } from '@calendar/ai';
import { useAskThread } from '@calendar/app-state';
import { type CalendarInfo, LESSON_ASK_QUESTION, type TaskListInfo } from '@calendar/core';
import { type ComponentProps, useState } from 'react';
import {
  assistantStatusOf,
  desktopAssistantModel,
  useAssistantModelState,
} from '../../ai/assistantModel.ts';
import { backend } from '../../backend.ts';
import { AskPanel } from './AskPanel.tsx';
import { SearchPanel } from './SearchPanel.tsx';

/**
 * Ask your calendar takes the search's place in its panel, from the Ask
 * row or ⌘↩ until Back or Escape. Its thread is kept by the app with the
 * search, so an answer's row opened and closed comes back to it; ⌘F is
 * the search again.
 */
export const useAskMode = ({
  calendars,
  taskLists,
  timeZone,
}: {
  readonly calendars: ReadonlyArray<CalendarInfo>;
  readonly taskLists: ReadonlyArray<TaskListInfo>;
  readonly timeZone: string;
}) => {
  const ready = assistantStatusOf(useAssistantModelState()) === 'ready';
  const thread = useAskThread({
    backend,
    calendars,
    // The Ask lesson's question has an answer before the model is here.
    model: ready ? desktopAssistantModel : lessonDemoModel,
    taskLists,
    timeZone,
  });
  const [asking, setAsking] = useState(false);
  return {
    asking,
    /** Back to the search. */
    leave: () => setAsking(false),
    /** The Ask row's words, or the lesson's question: a new thread. */
    start: (question: string) => {
      setAsking(true);
      // Without the model the panel shows its notice: only the lesson's question is answered.
      if (ready || question === LESSON_ASK_QUESTION) {
        void thread.start(question);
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
    <SearchPanel {...search} onAsk={ask.start} />
  );
}
