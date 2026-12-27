import { lessonDemoModel, tunedJobs } from '@calendar/ai';
import {
  type AskThreadTurn,
  useAskThread,
  useCalendars,
  useMarkLesson,
  useQuickAddModel,
  useTaskLists,
  useTimeZones,
} from '@calendar/app-state';
import {
  LESSON_ASK_QUESTION,
  makeColorLookup,
  queryTerms,
  type SearchBestHit,
  type SearchNames,
  searchQuerySentence,
  Temporal,
} from '@calendar/core';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { OwnSafeAreaView } from './OwnSafeAreaView.ts';
import { useAssistant } from '../assistantRuntime.ts';
import { backendClient } from '../backend.ts';
import { speech } from '../speech.ts';
import { AssistantBar } from './assistant/AssistantBar.tsx';
import { AssistantModelNotice, ServerStandInNote } from './assistant/AssistantModelNotice.tsx';
import { useEditorHost } from './EditorHost.tsx';
import { handToSearch } from './searchHandoff.ts';
import { LessonBanner } from './lesson/LessonBanner.tsx';
import { EventRow, TaskRow } from './SearchRows.tsx';
import { actionText, type ThemeColors, useStyles, useTheme } from './theme.ts';
import { NoticeStack } from './Toast.tsx';

const NO_MOTION = {};

/** The Ask lesson's answers, for its question before the model is here. */
const lessonJobs = tunedJobs(lessonDemoModel);

const NO_MARKS: ReturnType<typeof queryTerms> = [];

/**
 * One question and its answer: the sentence, the rows it stands on, what
 * was looked for. An act ("plan another one next Friday") is answered
 * with what the editor opened on, and the entry it was about.
 */
function Turn({
  names,
  onUsed,
  timeZone,
  today,
  turn,
}: {
  names: SearchNames;
  /** A row opened or "Looked for" taken: the answer was used. */
  onUsed: () => void;
  timeZone: string;
  today: string;
  turn: AskThreadTurn;
}) {
  const styles = useStyles(makeStyles);
  const host = useEditorHost();
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);
  const lists = useMemo(
    () => new Map(taskLists.map((list) => [`${list.accountId}:${list.id}`, list])),
    [taskLists],
  );
  const { outcome } = turn;
  const rowOf = (row: SearchBestHit, marks: ReturnType<typeof queryTerms>) =>
    row.kind === 'event' ? (
      <EventRow
        color={colorOf(row.hit.event)}
        hit={row.hit}
        key={`${row.hit.event.accountId}:${row.hit.event.calendarId}:${row.hit.event.id}`}
        marks={marks}
        onPress={() => {
          onUsed();
          host.openEvent(row.hit.event);
        }}
        timeZone={timeZone}
        today={today}
      />
    ) : (
      <TaskRow
        key={`${row.task.accountId}:${row.task.listId}:${row.task.id}`}
        list={lists.get(`${row.task.accountId}:${row.task.listId}`)}
        marks={marks}
        onPress={() => {
          onUsed();
          host.openTask(row.task);
        }}
        task={row.task}
        today={today}
      />
    );
  return (
    <View style={styles.turn} testID="ask-turn">
      <Text style={styles.asked}>{turn.question}</Text>
      {outcome.kind === 'failed' ? (
        <Text style={[styles.sentence, styles.failed]} testID="ask-failed">
          {outcome.reason}
        </Text>
      ) : outcome.kind === 'nothing' ? (
        <Text style={styles.note} testID="ask-nothing">
          That asks your calendar nothing. Try “When did I last have lunch with Sarah?”
        </Text>
      ) : outcome.kind === 'acted' ? (
        <View testID="ask-acted">
          <Text selectable style={styles.sentence} testID="ask-sentence">
            {outcome.sentence}
          </Text>
          {rowOf(outcome.row, NO_MARKS)}
        </View>
      ) : (
        <View testID="ask-answer">
          <Text selectable style={styles.sentence} testID="ask-sentence">
            {outcome.sentence}
          </Text>
          {outcome.result.rows.map((row) => rowOf(row, queryTerms(outcome.query)))}
          {/* Two elements: a Text inside a Text loses its testID on iOS, which the flows tap. */}
          <View style={styles.lookedFor}>
            <Text style={styles.note}>Looked for: </Text>
            <Text
              accessibilityHint="Opens it in Search"
              accessibilityRole="button"
              onPress={() => {
                onUsed();
                handToSearch(outcome.query);
                router.back();
              }}
              style={[styles.note, styles.link]}
              testID="ask-looked-for"
            >
              {searchQuerySentence(outcome.query, names) || 'everything'}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Ask your calendar, pushed on the Search stack by its Ask row with the
 * words typed there (`q`, and a fresh `at` per opening, asked once): a
 * thread of questions and answers — a sentence the code writes, the rows
 * it stands on (each opens as a search result does), and what was looked
 * for, which goes back to Search as words and tokens. A follow-up reads
 * the question before it, or says what to do with what it found, which
 * opens the editor on it (`EditorHost.actOn`). The Assistant's bar asks: the microphone first,
 * Type for the keyboard. Without the Assistant's model, its notice stands
 * in the bar's place.
 *
 * Opened as the Ask lesson (`lesson`), its banner heads the thread while
 * the lesson's question is asked, by the lesson's demo until the model is
 * here: a question of the person's own, a row opened or "Looked for"
 * taken ticks it as done; Skip, or leaving with the banner up, as skipped.
 */
export function AskScreen() {
  const params = useLocalSearchParams<{ at?: string; lesson?: string; q?: string }>();
  const zones = useTimeZones();
  const timeZone = zones.loaded ? zones.primary : Temporal.Now.timeZoneId();
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  const assistant = useAssistant();
  const ready = assistant.status === 'ready';
  const { at, q } = params;
  // The lesson's question is the demo's until the model is here.
  const demo = !ready && params.lesson === '1' && q === LESSON_ASK_QUESTION;
  const host = useEditorHost();
  // Another tab in front keeps this screen mounted: the microphone ends with it.
  // A model server that stops answering puts a notice in the bar's place, and
  // the microphone's stop button goes with the bar: it ends then too.
  const focused = useIsFocused();
  // Whether this screen is what the person looks at: not once it was left,
  // another tab came in front, or a row's sheet opened over it.
  const inFront = useRef(false);
  useEffect(() => {
    inFront.current = focused;
    return () => {
      inFront.current = false;
    };
  }, [focused]);
  const thread = useAskThread({
    // The demo knows the lesson's question alone: any other gets the model's
    // own reason why not.
    ask: (input) =>
      (demo && input.question === LESSON_ASK_QUESTION ? lessonJobs : assistant.jobs).ask(input),
    backend: backendClient,
    calendars,
    // Words that say what to do with an answer's entry: its editor, over
    // this screen. Read once the screen is no longer in front, or a row's
    // sheet was asked for, they open nothing, and the thread says so.
    onAct: (opening) => inFront.current && host.actOn(opening),
    taskLists,
    timeZone,
  });
  const quick = useQuickAddModel({
    dropPhrase: thread.drop,
    // Hands-free waits for the question on its way, as typing does.
    hold: thread.pending !== null,
    off: !focused || !ready,
    onPhrase: thread.ask,
    speech,
  });
  // The Ask row's question is on its way without the bar: a follow-up
  // waits for it, as for the bar's own, to read the turn before it.
  const bar = thread.pending === null || quick.busy ? quick : { ...quick, busy: true };
  const [typing, setTyping] = useState(false);
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const scroller = useRef<ScrollViewInstance>(null);
  // How far iOS insets the thread under the see-through header: the top
  // padding of React Native's own SafeAreaView, which reads the view's own
  // safe area (the navigation bar's included, unlike the safe-area
  // context's), 0 until iOS has said.
  const [header, setHeader] = useState(0);
  const keepInView = useKeepInView(scroller, header);
  const shownTurn = useRef<AskThreadTurn | undefined>(undefined);
  const lesson = useAskLesson(thread);

  // The Ask row's words, asked once per opening, once the model (or the
  // lesson's demo) is here.
  const asked = useRef<string | undefined>(undefined);
  const { start } = thread;
  const askOpening = useEffectEvent((question: string) => {
    if (params.lesson === '1') {
      lesson.open();
    }
    void start(question);
  });
  // One question per opening.
  useEffect(() => {
    if ((ready || demo) && q && at && asked.current !== at) {
      asked.current = at;
      askOpening(q);
    }
  }, [at, demo, q, ready]);

  const asking = thread.pending ?? quick.pending ?? null;
  // A question being asked shows at the end; its answer from its own start (`Turn`).
  useEffect(() => {
    if (asking !== null) {
      keepInView.follow({ kind: 'end' });
    }
  }, [asking, keepInView]);
  const names: SearchNames = { calendars, taskLists, today: thread.today };
  return (
    <View style={styles.screen} testID="ask-screen">
      <OwnSafeAreaView pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View onLayout={(event) => setHeader(event.nativeEvent.layout.y)} />
      </OwnSafeAreaView>
      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={(_, height) => keepInView.measured({ content: height })}
        onLayout={(event) => keepInView.measured({ view: event.nativeEvent.layout.height })}
        onScrollBeginDrag={keepInView.stop}
        ref={scroller}
        scrollToOverflowEnabled
        testID="ask-thread"
      >
        {lesson.shown ? <LessonBanner id="search" onSkip={() => lesson.end('skipped')} /> : null}
        {thread.turns.length === 0 && asking === null ? (
          <View style={styles.hint} testID="ask-hint">
            <Text style={styles.note}>Ask about your events and to-dos:</Text>
            <Text style={styles.note}>“When did I last have lunch with Sarah?”</Text>
            <Text style={styles.note}>“How often did I go swimming this year?”</Text>
            <Text style={styles.note}>“What’s on next week?”</Text>
          </View>
        ) : null}
        {thread.turns.map((turn, index) => (
          <View
            key={index}
            onLayout={(event) => {
              // The latest answer in view from its start, the sentence above its rows.
              if (index === thread.turns.length - 1 && shownTurn.current !== turn) {
                shownTurn.current = turn;
                keepInView.follow({ kind: 'turn', y: event.nativeEvent.layout.y });
              }
            }}
          >
            <Turn
              names={names}
              onUsed={() => lesson.end('done')}
              timeZone={timeZone}
              today={thread.today}
              turn={turn}
            />
          </View>
        ))}
        {asking === null ? null : (
          <View style={styles.turn} testID="ask-pending">
            <Text style={[styles.asked, styles.askedPending]}>{asking}</Text>
            <View style={styles.looking}>
              <ActivityIndicator color={colors['text-secondary']} size="small" />
              <Text style={styles.note}>Looking…</Text>
            </View>
          </View>
        )}
      </ScrollView>
      {/* Search's notices lie under this screen: its own stand above the question bar. */}
      <NoticeStack />
      <ServerStandInNote assistant={assistant} style={styles.standIn} />
      {assistant.status === null || ready ? (
        <AssistantBar
          hasDrafts={false}
          micStyle={NO_MOTION}
          onTyping={setTyping}
          previewing={false}
          quick={bar}
          status={assistant.status}
          typing={typing}
          words={{ label: 'Type a question', placeholder: 'Type a question' }}
        />
      ) : (
        <View style={styles.notice}>
          <AssistantModelNotice assistant={assistant} />
        </View>
      )}
    </View>
  );
}

type Follow = { readonly kind: 'end' } | { readonly kind: 'turn'; readonly y: number };

/**
 * What the thread keeps in view until the person scrolls it: the end while
 * a question is asked, then the answer from its start. Under the Search
 * stack's see-through header iOS insets the thread by the header's height,
 * so it rests at minus that height: it scrolls only when it overflows what
 * shows below the header, and never above its rest (`scrollToEnd`, or an
 * offset of 0, slides a short thread under the header). Until the header's
 * height is known it does not scroll at all. React Native clamps
 * `scrollTo` at 0 without `scrollToOverflowEnabled`; this clamps by itself
 * instead.
 */
const useKeepInView = (scroller: RefObject<ScrollViewInstance | null>, header: number) => {
  const state = useRef<{ content: number; follow: Follow | null; view: number }>({
    content: 0,
    follow: null,
    view: 0,
  });
  const keepInView = useMemo(() => {
    const apply = () => {
      const { content, follow, view } = state.current;
      if (follow === null || view === 0 || header === 0) {
        return;
      }
      const most = Math.max(content - view, -header);
      const y =
        follow.kind === 'end' ? most : Math.min(Math.max(follow.y - 8 - header, -header), most);
      scroller.current?.scrollTo({ animated: true, y });
    };
    return {
      apply,
      follow: (follow: Follow) => {
        state.current.follow = follow;
        apply();
      },
      measured: ({ content, view }: { content?: number; view?: number }) => {
        state.current.content = content ?? state.current.content;
        state.current.view = view ?? state.current.view;
        apply();
      },
      stop: () => {
        state.current.follow = null;
      },
    };
  }, [header, scroller]);
  // The header's height came after what is to be kept in view.
  useEffect(() => keepInView.apply(), [keepInView]);
  return keepInView;
};

/**
 * The Ask lesson's banner: open from the lesson's question on, ended once
 * by a second question (the person's own), a used answer or Skip — or
 * by leaving with it up, as skipped.
 */
const useAskLesson = (thread: ReturnType<typeof useAskThread>) => {
  const markLesson = useMarkLesson();
  const [shown, setShown] = useState(false);
  const shownRef = useRef(false);
  const end = (mark: 'done' | 'skipped') => {
    if (shownRef.current) {
      shownRef.current = false;
      setShown(false);
      void markLesson('search', mark);
    }
  };
  // The lesson asks one question; a second is the person's own.
  const asked = thread.turns.length + (thread.pending === null ? 0 : 1);
  const settle = useEffectEvent(() => {
    if (asked > 1) {
      end('done');
    }
  });
  useEffect(() => settle(), [asked]);
  const leave = useEffectEvent(() => end('skipped'));
  useEffect(() => () => leave(), []);
  return {
    end,
    open: () => {
      shownRef.current = true;
      setShown(true);
    },
    shown,
  };
};

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    asked: {
      alignSelf: 'flex-end',
      backgroundColor: colors.primary,
      borderBottomRightRadius: 4,
      borderRadius: 18,
      color: colors['on-primary'],
      fontSize: 16,
      marginLeft: 48,
      overflow: 'hidden',
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    askedPending: {
      opacity: 0.7,
    },
    content: {
      gap: 16,
      paddingBottom: 16,
      paddingHorizontal: 16,
    },
    failed: {
      color: colors.danger,
    },
    hint: {
      gap: 6,
      paddingTop: 8,
    },
    link: {
      ...actionText(colors),
    },
    lookedFor: {
      flexDirection: 'row',
      flexWrap: 'wrap',
    },
    looking: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
    },
    note: {
      color: colors['text-secondary'],
      fontSize: 14,
    },
    notice: {
      paddingBottom: 12,
      paddingHorizontal: 16,
    },
    screen: {
      backgroundColor: colors.canvas,
      flex: 1,
    },
    sentence: {
      color: colors.text,
      fontSize: 16,
      paddingBottom: 4,
    },
    // Over the bar, the width of its field.
    standIn: {
      paddingBottom: 6,
      paddingHorizontal: 16,
    },
    turn: {
      gap: 8,
    },
  });
