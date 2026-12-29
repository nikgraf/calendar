import { sessionSink } from '../assistantSessions.ts';
import {
  demoesLesson,
  type EditorConfirmRequest,
  type EditorSeed,
  type EditorSourceKind,
  type EditorView,
  editorTitle,
  openingWords,
  ownStateOf,
  useLatched,
  useMarkLesson,
  useQuickAddModel,
  useSaidOnOpen,
  useThreadEditor,
  type TaskEditorSeed,
  type ViewSwitch,
  viewMounted,
  viewShown,
} from '@calendar/app-state';
import {
  type BirthdayOccurrence,
  type CalendarInfo,
  type ItemKind,
  lessonDemoNext,
  type LessonId,
  type TaskListInfo,
  type TaskRecord,
} from '@calendar/core';
import { type ReactNode, type Ref, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActionSheetIOS,
  useWindowDimensions,
  Alert,
  Keyboard,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { OwnSafeAreaView } from './OwnSafeAreaView.ts';
import Animated, { type AnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { speech } from '../speech.ts';
import { backendClient } from '../backend.ts';
import {
  type AssistantModelState,
  lessonDemoModel,
  lessonModelCopy,
  lessonOffer,
  type ModelStatus,
  speechModelBytes,
  PUBLISHED_MODEL,
  tunedReader,
} from '@calendar/ai';
import type { AssistantDownload } from '../assistantDownload.ts';
import { assistantDownload, runAssistantModelAction, useAssistant } from '../assistantRuntime.ts';
import { parakeet, useParakeetState } from '../parakeetRuntime.ts';
import { AssistantBar, type BarDemo, demoHoldsBar } from './assistant/AssistantBar.tsx';
import { AssistantFlow } from './assistant/AssistantFlow.tsx';
import { AssistantModelNotice, ServerStandInNote } from './assistant/AssistantModelNotice.tsx';
import { AssistantView } from './assistant/AssistantView.tsx';
import { DraftPager } from './assistant/DraftPager.tsx';
import { PILLS_SHOWN, pillTuckAfter } from './assistant/pillTuck.ts';
import { StepPill } from './assistant/StepPill.tsx';
import { TuckAway } from './assistant/TuckAway.tsx';
import { useKeyboardInset } from './assistant/useKeyboardInset.ts';
import { UseStepCard } from './assistant/UseStepCard.tsx';
import { SwitchAnchorContext, useViewSwitch } from './assistant/useViewSwitch.ts';
import { SwitchCapsule } from './assistant/SwitchCapsule.tsx';
import { BirthdayDetail } from './BirthdayDetail.tsx';
import { type EditorHold, SwipeGuard, useDiscard } from './discardGuard.tsx';
import { useSheetStyles } from './editSheetShared.ts';
import { EventEditForm } from './EventEditForm.tsx';
import { FieldFlashContext, FlashView } from './FlashView.tsx';
import { ScopePicker, ScopeRow, type ScopeAction } from './SeriesScope.tsx';
import { Row, Section } from './GroupedList.tsx';
import { LessonBanner } from './lesson/LessonBanner.tsx';
import { ReminderEditForm } from './ReminderEditForm.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { TaskCheck } from './TaskCheck.tsx';
import { TaskEditForm } from './TaskEditForm.tsx';
import { SheetButton } from './SheetButton.tsx';
import { BOX_FONT_SCALE, groupedGround, useTheme } from './theme.ts';

/** An existing item, a prefilled slot, or a thread of drafts (a capture's events). */
export type EditSeed = EditorSeed;

export type { EditorView } from '@calendar/app-state';

/** How far above the sheet's bottom edge the form's pills float, over the home indicator. */
const PILL_GAP = 10;
/** A pill's height, and the gap to the "Use this" card above it. */
const PILL_HEIGHT = 44;

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

const KIND_LABELS: Record<ItemKind, string> = {
  event: 'Event',
  reminder: 'Reminder',
  task: 'Task',
};

/**
 * The alert for a save, move, conversion or create-mode switch that drops
 * something (guests, a due time…), and for a delete, whose summary is the
 * whole question.
 */
const wording = (
  request: EditorConfirmRequest,
): {
  readonly message: string | undefined;
  readonly no: string;
  readonly title: string;
  readonly yes: string;
} => {
  const subject = capitalize(request.subject);
  const other = request.target ?? (request.subject === 'event' ? 'task' : 'event');
  switch (request.kind) {
    case 'allEvents':
      return {
        message: request.summary,
        no: 'Keep Editing',
        title: 'Change all events?',
        yes: 'Save',
      };
    case 'create':
      return {
        message: request.summary,
        no: 'Keep Editing',
        title: `Save ${request.subject}?`,
        yes: 'Save',
      };
    case 'move':
      return {
        message: request.summary,
        no: 'Keep Here',
        title: `Move ${request.subject}?`,
        yes: 'Move',
      };
    case 'convert':
      return {
        message: request.summary,
        no: `Keep as ${subject}`,
        title: `Convert ${request.subject}?`,
        yes: 'Convert',
      };
    case 'switch':
      return {
        message: request.summary,
        no: `Keep as ${subject}`,
        title: `Switch to ${other}?`,
        yes: 'Switch',
      };
    case 'delete':
      return { message: undefined, no: 'Cancel', title: request.summary, yes: 'Delete' };
  }
};
/** The native alert for an editor's lossy save, move, conversion or switch, and for a delete. */
export const confirmEditorRequest = (request: EditorConfirmRequest): Promise<boolean> =>
  new Promise((resolve) => {
    const { message, no, title, yes } = wording(request);
    Alert.alert(title, message, [
      { onPress: () => resolve(false), style: 'cancel', text: no },
      { onPress: () => resolve(true), style: 'destructive', text: yes },
    ]);
  });

type Editor = ReturnType<typeof useThreadEditor>;

/** The editor is writing: its own save or delete, or a batch. */
const isBusy = ({ eventModel, kinds, taskModel, write }: Editor): boolean =>
  (kinds.mode === 'todo' ? taskModel.busy : eventModel.busy) || write.busy;

/**
 * The Create lesson, around an editor: the first phrase taken, or a
 * save, ticks it as done; the editor going away without either (Cancel,
 * Skip, a swipe down) ticks it as skipped. Once tried, the banner keeps
 * its hint over the draft but loses Skip, which closes the editor — with
 * the draft in it.
 */
const useLessonTry = (lesson: EditSeed['lesson']) => {
  const markLesson = useMarkLesson();
  const tried = useRef(false);
  const [open, setOpen] = useState(lesson !== undefined);
  const done = () => {
    if (lesson && !tried.current) {
      tried.current = true;
      setOpen(false);
      void markLesson(lesson, 'done');
    }
  };
  const leave = useEffectEvent(() => {
    if (lesson && !tried.current) {
      void markLesson(lesson, 'skipped');
    }
  });
  useEffect(() => () => leave(), []);
  return { done, open };
};

/** The header that stays put: Cancel · title · Save, the two as capsules a thumb finds. */
function EditorHeader({
  birthday,
  editor,
  onClose,
  presentation,
  title,
}: {
  readonly birthday: boolean;
  readonly editor: Editor;
  readonly onClose: () => void;
  /** The route's header sits on the grouped ground, the modal's on the plain sheet. */
  readonly presentation: 'modal' | 'route';
  readonly title: string;
}) {
  const styles = useSheetStyles();
  const { eventModel, kinds, previewing, taskModel, write } = editor;
  const busy = isBusy(editor);
  const nothingToSave =
    birthday ||
    (kinds.mode === 'todo' && taskModel.readOnly) ||
    (kinds.mode === 'event' && eventModel.readOnly);
  // An older step on show is kept or left before anything is written.
  const converting = eventModel.isRecurring && kinds.mode === 'todo';
  const saveOff =
    write.busy ||
    previewing ||
    kinds.checking ||
    (converting && kinds.kind === 'reminder' && taskModel.unsupportedSeries);
  return (
    <View style={styles.editorHeader}>
      <View style={styles.capsuleSide}>
        <SheetButton
          ground={presentation === 'route' ? 'grouped' : 'plain'}
          label={birthday ? 'Done' : 'Cancel'}
          onPress={onClose}
          testID="editor-cancel"
        />
      </View>
      <Text maxFontSizeMultiplier={BOX_FONT_SCALE} numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      <View style={styles.capsuleSide}>
        {nothingToSave ? null : (
          <SheetButton
            busy={busy}
            disabled={saveOff}
            label={converting ? 'Convert' : 'Save'}
            onPress={() => void (kinds.mode === 'todo' ? taskModel.save() : eventModel.save())}
            primary
            testID="event-save"
          />
        )}
      </View>
    </View>
  );
}

/**
 * Event | Task | Reminder, only the kinds something can hold, at the
 * form's top: a choice made once, so it scrolls with the form. Left out
 * for a birthday, a read-only item and where there is one kind.
 */
function KindControl({
  birthday,
  editor,
  onScope,
  sourceKind,
}: {
  readonly birthday: boolean;
  readonly editor: Editor;
  readonly onScope: (action: EditorAction) => void;
  readonly sourceKind: EditorSourceKind;
}) {
  const styles = useSheetStyles();
  const { eventModel, kinds, marks, previewing, taskModel } = editor;
  const { available, kind, switchTo } = kinds;
  const { fontScale, width } = useWindowDimensions();
  const select = (next: ItemKind) => {
    if (
      kind === 'event' &&
      next !== 'event' &&
      eventModel.isRecurring &&
      (!eventModel.scopeChosen ||
        kinds.convertBlocked ||
        (next === 'reminder' &&
          eventModel.scope === 'series' &&
          eventModel.repeatLoaded &&
          !eventModel.repeatSummary))
    ) {
      if (kinds.checking) {
        void switchTo(kind);
      }
      onScope(next);
      return;
    }
    void switchTo(next);
  };
  const busy = isBusy(editor);
  const show =
    !birthday &&
    available.length > 1 &&
    !(sourceKind === 'event' && eventModel.readOnly) &&
    !(sourceKind === 'task' && taskModel.readOnly);
  if (!show) {
    return null;
  }
  if (fontScale > 1.35 || width / fontScale < 315) {
    return (
      <Section tight>
        <Row
          disabled={busy || previewing}
          onPress={() =>
            ActionSheetIOS.showActionSheetWithOptions(
              {
                cancelButtonIndex: available.length,
                options: [...available.map((option) => KIND_LABELS[option]), 'Cancel'],
                title: 'Kind',
              },
              (index) => {
                const picked = available[index];
                if (picked) {
                  select(picked);
                }
              },
            )
          }
          testID="editor-kind"
          title="Kind"
          value={KIND_LABELS[kind]}
        />
      </Section>
    );
  }
  return (
    <View style={styles.topControl}>
      {/* A step that made the item the other kind: the control stays marked. */}
      <FlashView
        bleedX={4}
        bleedY={4}
        flash={marks?.fields.has('kind') ? marks.key : null}
        lasting
        style={styles.modeFlash}
      >
        <SegmentedControl
          accessibilityLabel="Kind"
          ground
          grow
          large
          onChange={select}
          options={available.map((option) => ({
            disabled: busy || previewing,
            label: KIND_LABELS[option],
            testID: `mode-${option}`,
            value: option,
          }))}
          value={kind}
        />
      </FlashView>
    </View>
  );
}

/**
 * The fields: a to-do's completion row, then the form its kind and
 * provider pick — a Reminders list exposes time, priority, alert, repeat
 * and URL; a Google list gets the plain title, date and notes; the kind
 * control moves between the providers, the list picker stays within one.
 * The fields the step on show changed stay marked (`FieldFlash` in the
 * forms). A new item's title does not take the focus: the keyboard would
 * cover the form the Assistant, or a tap, just brought up.
 */
function EditorForm({
  bare,
  birthday,
  editor,
  flipped,
  holds,
  onScope,
  sourceKind,
  task,
  timeZone,
}: {
  readonly bare: boolean;
  readonly birthday: BirthdayOccurrence | undefined;
  readonly editor: Editor;
  /** Mounted by a switch from the Assistant: the keyboard must not rise under the motion. */
  readonly flipped: boolean;
  /** Closing would lose something: an unsaved change, or words to the Assistant not taken yet. */
  readonly holds: boolean;
  readonly onScope: (action: EditorAction) => void;
  readonly sourceKind: EditorSourceKind;
  readonly task: TaskRecord | undefined;
  readonly timeZone: string;
}) {
  const { eventModel, kinds, marks, taskModel } = editor;
  const busy = isBusy(editor);
  const done = task?.status === 'completed';
  const completionTitle = done ? 'Mark as Incomplete' : 'Mark as Done';
  const { toggleCompletion } = taskModel;
  const confirmDiscard = () =>
    new Promise<boolean>((resolve) => {
      Alert.alert('Discard unsaved edits?', 'Changing completion closes this editor.', [
        { onPress: () => resolve(false), style: 'cancel', text: 'Keep Editing' },
        { onPress: () => resolve(true), style: 'destructive', text: completionTitle },
      ]);
    });
  const recurring = sourceKind === 'event' && eventModel.isRecurring;
  const autoFocusTitle = sourceKind !== 'new' && !flipped && !recurring;
  const action = kinds.kind === 'event' ? 'edit' : kinds.kind;
  const scopeRow =
    recurring && !eventModel.readOnly ? (
      <ScopeRow
        action={action}
        disabled={busy || kinds.checking}
        model={eventModel}
        onPress={() => onScope(action)}
        task={taskModel}
      />
    ) : null;
  const fields = birthday ? (
    <BirthdayDetail occurrence={birthday} timeZone={timeZone} />
  ) : kinds.mode !== 'todo' ? (
    <EventEditForm
      autoFocusTitle={autoFocusTitle}
      bare={bare}
      model={eventModel}
      scopeRow={scopeRow}
    />
  ) : taskModel.provider === 'apple' ? (
    <ReminderEditForm
      autoFocusTitle={autoFocusTitle}
      bare={bare}
      scopeRow={scopeRow}
      task={task}
      taskModel={taskModel}
    />
  ) : (
    <TaskEditForm
      autoFocusTitle={autoFocusTitle}
      bare={bare}
      scopeRow={scopeRow}
      task={task}
      taskModel={taskModel}
    />
  );
  return (
    <FieldFlashContext value={marks}>
      {kinds.mode === 'todo' && toggleCompletion ? (
        <Section tight>
          <Row
            accessibilityLabel="Completed"
            accessibilityRole="checkbox"
            accessibilityState={{ checked: done }}
            disabled={busy}
            leading={<TaskCheck checked={done} size="list" />}
            // Anything not saved yet is asked about, as Cancel asks: an edit
            // by hand, a phrase to the Assistant, also one still on its way.
            onPress={() => void toggleCompletion(holds ? confirmDiscard : undefined)}
            testID="task-editor-completion"
            title={completionTitle}
          />
        </Section>
      ) : null}
      {fields}
    </FieldFlashContext>
  );
}

/** Whether VoiceOver is on: what hides on a gesture stays put for it. */
const useScreenReader = (): boolean => {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let gone = false;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (!gone) {
        setOn(enabled);
      }
    });
    const changed = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      gone = true;
      changed.remove();
    };
  }, []);
  return on;
};

/**
 * Whether the capsule between the views has room: never with the
 * keyboard up; in the Assistant once the model's state is known (the bar
 * is there then) and while its field is closed; over the form while its
 * pills are (they tuck away while it is scrolled down, but not with an
 * older step on show or under VoiceOver).
 */
const capsuleShown = ({
  demoBar,
  keyboard,
  previewing,
  screenReader,
  shown,
  status,
  tucked,
  typing,
}: {
  /** The Create lesson's demo holds the bar (its phrase, or the way on to the Form). */
  readonly demoBar: boolean;
  readonly keyboard: number;
  readonly previewing: boolean;
  readonly screenReader: boolean;
  readonly shown: EditorView;
  readonly status: ModelStatus | null;
  readonly tucked: boolean;
  readonly typing: boolean;
}): boolean =>
  keyboard === 0 &&
  (shown === 'assistant'
    ? status !== null && !typing && !demoBar
    : !tucked || previewing || screenReader);

/**
 * One of the two views, filling the editor below its header. While the
 * switch runs both are there, one over the other; the one leaving takes
 * no touch and is out of VoiceOver's reach (the outgoing title has been
 * measured by then).
 */
function SwitchLayer({
  children,
  state,
  style,
  view,
}: {
  readonly children: ReactNode;
  readonly state: ViewSwitch;
  readonly style: AnimatedStyle<ViewStyle>;
  readonly view: EditorView;
}) {
  const leaving = state.kind === 'flight' && state.from === view;
  return (
    <Animated.View
      accessibilityElementsHidden={leaving}
      importantForAccessibility={leaving ? 'no-hide-descendants' : 'auto'}
      pointerEvents={leaving ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, style]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * The form as the route's view: the fields scrolling, and over their
 * bottom edge, by the thumb, the steps on the left, the way back to the
 * Assistant on the right and, above them, an older step on show with
 * "Use this". They get out of the way while the form is scrolled down
 * and come back on a scroll up (`pillTuck.ts`), so what a scroll just
 * brought up is in reach at once — a chip under the Assistant pill used
 * to take the tap meant for it; not while an older step is on show
 * (its "Use this" is the way on) and not under VoiceOver. Nothing floats
 * while the keyboard is up: there is no room for it over the field being
 * typed into.
 */
function FormView({
  assists,
  banner,
  children,
  contentStyle,
  editor,
  onTucked,
}: {
  readonly assists: boolean;
  /** Above the fields: the lesson's frame (without the model, the form is where the lesson opens). */
  readonly banner: ReactNode;
  readonly children: ReactNode;
  /** The switch's motion for the fields (`useViewSwitch`): they ride, the pills over them stay put. */
  readonly contentStyle: AnimatedStyle<ViewStyle>;
  readonly editor: Editor;
  /** The pills went out of the way, or came back: the sheet's capsule goes with them. */
  readonly onTucked: (tucked: boolean) => void;
}) {
  const styles = useSheetStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const screenReader = useScreenReader();
  const { previewing, steps } = editor;
  const pillBottom = insets.bottom + PILL_GAP;
  const ground = groupedGround(colors);
  const floating = keyboard === 0 && (assists || steps.of > 0);
  // Where the scroll stands against its last turn is a ref: only a flip renders.
  const tuck = useRef(PILLS_SHOWN);
  const [tucked, setTucked] = useState(false);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    tuck.current = pillTuckAfter(
      tuck.current,
      contentOffset.y,
      contentSize.height - layoutMeasurement.height,
    );
    setTucked(tuck.current.tucked);
    onTucked(tuck.current.tucked);
  };
  // The next form starts at its top, its pills shown.
  useEffect(() => () => onTucked(false), [onTucked]);
  return (
    <View style={styles.route}>
      <Animated.View style={[styles.route, contentStyle]}>
        <ScrollView
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={floating ? styles.floatingRoom : undefined}
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          {banner}
          {/* An older step on show is looked at, not edited. */}
          <View pointerEvents={previewing ? 'none' : 'auto'}>{children}</View>
        </ScrollView>
      </Animated.View>
      {floating ? (
        <TuckAway tucked={tucked && !previewing && !screenReader}>
          {/* The rows under the pills recede into the ground, so the pills read. */}
          <View
            pointerEvents="none"
            style={[
              styles.pillFade,
              {
                backgroundImage: `linear-gradient(to bottom, ${ground}00, ${ground} 62%)`,
                height: pillBottom + PILL_HEIGHT + (previewing ? 124 : 44),
              },
            ]}
          />
          {previewing ? (
            <UseStepCard bottom={pillBottom + PILL_HEIGHT + 12} editor={editor} />
          ) : null}
          <StepPill bottom={pillBottom} steps={steps} />
        </TuckAway>
      ) : null}
    </View>
  );
}

/**
 * The shell for creating and editing events, tasks and reminders: a
 * header that stays put (Cancel · title · Save, as capsules), then one
 * of two views of the same draft, as on the desktop (`useThreadEditor`).
 *
 * Assistant is a conversation (`AssistantView`): a phrase, spoken or
 * typed, makes the draft(s) or changes them; each answer is the item as
 * a card with what changed marked, and what the assistant has to ask (a
 * place, a contact, a free slot) sits under the newest card. Its bar is
 * at the bottom by the thumb: Type · the microphone · Form. Form is the
 * fields, and needs no model: the Event | Task | Reminder control (only
 * the kinds something can hold) and the grouped cards of EventEditForm /
 * TaskEditForm / ReminderEditForm, with the way back to the Assistant
 * and the steps floating over its bottom edge, out of the way while the
 * form is scrolled down. The form rises out of the newest card and folds
 * back into it (`useViewSwitch`): at rest one view is mounted, while the
 * switch runs both are. The draft is the thread's, so nothing is lost in
 * a flip, and dictation goes on behind the form until a field is edited
 * by hand.
 *
 * The calendar's "+", a share and the Create lesson open on the
 * Assistant — unless the model turns out not to be ready before anything
 * was said, when the editor falls back to the Form once; a slot drawn on
 * the grid, a to-do's "+" and a saved item open on the Form. A read-only
 * item, a birthday and an editor opened to convert have the Form alone.
 *
 * A phrase, an edit by hand and a picked choice are the thread's steps.
 * The pill steps back and forward through them; an older step on show is
 * looked at, not edited — the form does not take touches, Save is off —
 * until "Use this" keeps it (and lets the later steps go) or the newest
 * is shown again. The fields the step on show changed stay marked. With
 * several drafts (a share) the pager, Remove and "Add all" sit under the
 * header in either view; Save on one of several writes it and moves to
 * the next.
 */

/**
 * The Create lesson while the Assistant's model is not on this iPhone:
 * the real editor over v2's answers to the lesson's two phrases
 * (`lessonDemo.ts`), until the model is ready.
 */
const demoReader = tunedReader(lessonDemoModel);

/**
 * The lesson's offer, pressed: the Assistant's model, Parakeet beside it
 * (`both`, Download Models), or Parakeet alone; "Download Only Phrases
 * Model" (`decline`) still fetches the Assistant's model, and switches
 * Parakeet off, as "Skip Speech Model" (`decline-parakeet`) does alone.
 */
const runOffer = (
  download: AssistantDownload,
  kind:
    | 'both'
    | 'decline'
    | 'decline-parakeet'
    | 'download'
    | 'mobile'
    | 'parakeet'
    | 'parakeet-mobile'
    | 'parakeet-retry'
    | 'retry',
) => {
  switch (kind) {
    case 'parakeet-mobile':
      void parakeet().allowMobileData();
      return;
    case 'parakeet-retry':
      void parakeet().retry();
      return;
    case 'both':
      void download.agree('wifi');
      void parakeet().download('wifi');
      return;
    case 'parakeet':
      void parakeet().download('wifi');
      return;
    case 'decline':
      void download.agree('wifi');
      void parakeet().setOn(false);
      return;
    case 'decline-parakeet':
      void parakeet().setOn(false);
      return;
    case 'download':
    case 'mobile':
    case 'retry':
      runAssistantModelAction(kind);
  }
};

/**
 * A lesson's frame, over either view. In the Create lesson without the
 * model (`model`, its state, given then and once the model came during
 * the demo) it says what the Assistant is and offers the download, the
 * demo standing in; once the model is here, that it is. Parakeet is
 * offered beside it (`lessonOffer`) while it is on and not here.
 */
function LessonFrame({
  download,
  id,
  model,
  onSkip,
}: {
  readonly download: AssistantDownload;
  readonly id: LessonId;
  readonly model: AssistantModelState | undefined;
  readonly onSkip: (() => void) | undefined;
}) {
  const parakeetState = useParakeetState();
  // The release's own size where the download cannot say (a build without the module).
  const assistantBytes = download.size() ?? PUBLISHED_MODEL.bytes;
  const own =
    model === undefined
      ? undefined
      : lessonModelCopy(model, {
          device: 'iPhone',
          network: download.network(),
          size: assistantBytes,
        });
  const copy =
    id === 'create'
      ? lessonOffer(own, parakeetState, {
          assistantBytes,
          device: 'iPhone',
          network: parakeet().network(),
        })
      : own;
  const offer = copy?.action;
  const declined = offer?.kind === 'both' ? 'decline' : 'decline-parakeet';
  return (
    <LessonBanner
      action={
        offer === undefined
          ? undefined
          : { label: offer.label, onPress: () => runOffer(download, offer.kind) }
      }
      decline={
        copy !== undefined && 'decline' in copy && copy.decline !== undefined
          ? { label: copy.decline, onPress: () => runOffer(download, declined) }
          : undefined
      }
      explain={
        copy !== undefined && 'explain' in copy && copy.explain === true ? (
          <AssistantFlow
            compact
            sizes={{
              phrases: assistantBytes,
              speech: speechModelBytes(parakeetState.recogniser),
            }}
          />
        ) : undefined
      }
      id={id}
      more={copy !== undefined && 'more' in copy ? copy.more : undefined}
      note={copy?.text}
      onSkip={onSkip}
      progress={copy?.progress}
    />
  );
}

type StepLine = ReturnType<typeof useThreadEditor>['steps']['line'];

/** The phrases the thread has taken so far, oldest first (the demo goes by them). */
const saidSoFar = (line: StepLine) =>
  line.flatMap(({ step }) => (step.kind === 'phrase' ? [step.utterance] : []));

/**
 * The Create lesson's demo in the bar (`BarDemo`), while it runs: what
 * it answers next — the lesson's phrase, then its change — kept in the
 * field once the last one is taken (the first comes with the lesson's
 * seed), so the pending line shows it as said.
 */
const useDemoBar = ({
  demo,
  formOnly,
  line,
  onForm,
  setPhrase,
}: {
  readonly demo: boolean;
  readonly formOnly: boolean;
  readonly line: StepLine;
  readonly onForm: () => void;
  readonly setPhrase: (phrase: string) => void;
}): BarDemo | undefined => {
  const next = demo ? lessonDemoNext(saidSoFar(line)) : undefined;
  useEffect(() => {
    if (next !== undefined) {
      setPhrase(next);
    }
  }, [next, setPhrase]);
  if (!demo) {
    return undefined;
  }
  if (next !== undefined) {
    return { kind: 'phrase', phrase: next };
  }
  return formOnly ? { kind: 'form', onForm } : { kind: 'wait' };
};

/**
 * The Assistant's field, open in place of its bar until `shut` holds: it
 * closes then, while rendering (no frame of it, nor a keyboard rising),
 * and stays closed until it is opened again.
 */
const useTypingField = (initial: boolean, shut: boolean) => {
  const [typing, setTyping] = useState(initial);
  if (shut && typing) {
    setTyping(false);
  }
  return [typing, setTyping] as const;
};

type EditorAction = Exclude<ScopeAction, 'delete'>;
function EditorScopePicker({
  editor,
  scopeAction,
  setScopeAction,
}: {
  editor: Editor;
  scopeAction: EditorAction | null;
  setScopeAction: (action: EditorAction | null) => void;
}) {
  const { kinds } = editor;
  return scopeAction ? (
    <ScopePicker
      action={scopeAction}
      model={editor.eventModel}
      onCancel={() => setScopeAction(null)}
      onChoose={(scope) => {
        setScopeAction(null);
        if (scopeAction === 'edit') {
          editor.eventModel.setScope(scope);
        } else {
          void kinds.switchTo(scopeAction, scope);
        }
      }}
      selected={
        kinds.mode === 'todo'
          ? editor.taskModel.convertScope
          : scopeAction === 'edit'
            ? editor.eventModel.scope
            : undefined
      }
      unavailable={editor.taskModel.unsupportedSeries}
    />
  ) : null;
}
function PreviewStatus({ editor }: { editor: Editor }) {
  const styles = useSheetStyles();
  const { eventModel, kinds, taskModel } = editor;
  if (!eventModel.isRecurring) {
    return null;
  }
  if (kinds.checking) {
    return (
      <Text accessibilityRole="alert" style={styles.formNote}>
        Checking repeat schedule…
      </Text>
    );
  }
  const saveError = kinds.mode === 'todo' ? taskModel.error : eventModel.error;
  return kinds.retryPreview && saveError ? (
    <Section tight>
      <Row onPress={() => void kinds.retryPreview?.()} testID="retry-conversion" title="Retry" />
    </Section>
  ) : null;
}

export function EventEditSheet({
  birthday,
  calendars,
  hold,
  initialKind,
  onCancel,
  onClose,
  onSaved,
  open = true,
  opensOn = 'form',
  presentation = 'modal',
  seed,
  task,
  taskLists,
  taskSeed,
  timeZone,
}: {
  /** Present when opened from a birthday chip: a read-only detail, nothing to edit. */
  birthday?: BirthdayOccurrence | undefined;
  calendars: ReadonlyArray<CalendarInfo>;
  /** What the host asks before something from outside takes this editor's place. */
  hold?: Ref<EditorHold> | undefined;
  /** The kind to open on: a to-do for the Tasks tab's "+", or the detail sheet's Convert. */
  initialKind?: ItemKind | undefined;
  /**
   * Cancel, where it does more than close: the editor the detail's Edit
   * or Convert turned the detail into turns back into it. `onClose`
   * otherwise.
   */
  onCancel?: (() => void) | undefined;
  /** Closes the editor: Save and Delete once the write is through, and Cancel without `onCancel`. */
  onClose: () => void;
  /** Save went through, as an event or a task (capture marks its row added). */
  onSaved?: (() => void) | undefined;
  /**
   * The host still shows this editor: its own closes since (Save, Delete,
   * a share) are not swipes to hold (`useDiscard`).
   */
  open?: boolean | undefined;
  /** The view to start on, where there are two. */
  opensOn?: EditorView | undefined;
  /**
   * 'modal': its own page sheet (the birthday detail). 'route': the body
   * of the editor's route (`app/editor.tsx`), which presents it.
   */
  presentation?: 'modal' | 'route' | undefined;
  seed: EditSeed;
  /** Present when the sheet was opened from a task chip (task edit mode). */
  task?: TaskRecord | undefined;
  taskLists: ReadonlyArray<TaskListInfo>;
  /** A new to-do's start: undated (the Tasks tab's "+") and the list to open in. */
  taskSeed?: Pick<TaskEditorSeed, 'dated' | 'listKey'> | undefined;
  timeZone: string;
}) {
  const styles = useSheetStyles();
  const sourceKind: EditorSourceKind = birthday
    ? 'birthday'
    : task
      ? 'task'
      : seed.event
        ? 'event'
        : 'new';
  const lesson = useLessonTry(seed.lesson);
  // The model the Assistant asks (`assistantRuntime.ts`): its own, whose
  // state is known at once (the fixture model, e2e, is ready unless a flow
  // says it is absent), or the server chosen, null until checked.
  const assistant = useAssistant();
  const { status } = assistant;
  const { finder, reader } = assistant.jobs;
  const demo = demoesLesson(seed.lesson, assistant);
  const editor = useThreadEditor({
    backend: backendClient,
    calendars,
    confirm: confirmEditorRequest,
    finder,
    initialKind,
    onClose,
    onSaved: () => {
      lesson.done();
      onSaved?.();
    },
    reader: demo ? demoReader : reader,
    seed,
    // The lesson's demo answers from a script: nothing of it is the user's.
    sessions: demo ? undefined : sessionSink,
    sourceKind,
    task,
    taskLists,
    taskSeed,
    timeZone,
  });
  const { drafts, kinds, onPhrase, previewing, steps } = editor;

  // The two views. Without an Assistant (a read-only item, a birthday, a
  // conversion) there is the form alone.
  const assists = editor.assistant !== 'none' && presentation === 'route';
  const switcher = useViewSwitch(assists ? opensOn : 'form');
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const screenReader = useScreenReader();
  // The form's pills out of the way while it is scrolled down. The capsule
  // between the views leaves with them, and with the Assistant's field
  // (`typing`, below).
  const [tucked, setTucked] = useState(false);
  const shown: EditorView = assists ? viewShown(switcher.state) : 'form';
  // The model's state known: not ready, and nothing said or typed yet, the
  // form is what there is to work with, once — the Assistant says why and
  // is a tap away. Not for the Create lesson, whose demo is the Assistant.
  const answered = useRef(false);
  const firstAnswer = useEffectEvent(() => {
    if (status !== 'ready' && steps.of === 0 && !demo) {
      switcher.snap('form');
    }
  });
  // The first answer only.
  useEffect(() => {
    if (status === null || answered.current) {
      return;
    }
    answered.current = true;
    firstAnswer();
  }, [status]);
  // The demo went on until the model came: the banner says it is here.
  const demoed = useLatched(demo);
  // Nothing to say a phrase to (no model, an older step on show), or the
  // form at rest (the Assistant gone, its field with it: it comes back
  // with the bar, not a keyboard rising under the switch): the field closes.
  const barOff = (status !== null && status !== 'ready') || previewing;
  const atForm = switcher.state.kind === 'rest' && switcher.state.view === 'form';
  // The Assistant's field, open in place of its bar.
  const [typing, setTyping] = useTypingField(seed.quickAddText !== undefined, barOff || atForm);
  const download = assistantDownload();
  // The lesson's banner offers the model in the demo; the notice would say it twice.
  const notice =
    status === null || status === 'ready' || demo ? undefined : (
      <AssistantModelNotice assistant={assistant} />
    );

  // What is said or typed to the Assistant. Here, above both views, so a
  // flip to the form neither drops the words nor ends the listening: an
  // edit by hand there does (`editKey`).
  const quick = useQuickAddModel({
    dropPhrase: editor.dropPhrase,
    editKey: editor.userEdits,
    hold: editor.applying,
    // The lesson's phrase, or words the editor says itself (`said`): kept here if they fail.
    initialText: openingWords(seed),
    // An older step on show: nothing is listened for, and listening ends.
    off: previewing,
    onPhrase: async (text, heard) => {
      const message = await onPhrase(text, heard);
      if (message === undefined) {
        lesson.done();
        // Taken: the field closes and its keyboard goes, so the answer is what
        // shows. Only this field's: by now the person may be typing in the
        // form, or in another screen once the editor closed.
        setTyping(false);
      }
      return message;
    },
    speech,
  });
  // An act from an Ask answer: its words are said once the draft is here.
  // Ask's field kept the focus under the sheet: its keyboard goes.
  useSaidOnOpen({
    editor,
    said: seed.said,
    send: (words) => {
      Keyboard.dismiss();
      return quick.submit(words);
    },
  });
  const barDemo = useDemoBar({
    demo,
    formOnly: status === 'unsupported',
    line: steps.line,
    onForm: () => switcher.flip('form', keyboard > 0),
    setPhrase: quick.give,
  });
  // Cancel, Skip and a swipe down ask first while the editor holds
  // something: the form's changes, a share's drafts, words in the field.
  const discard = useDiscard({
    held: quick.held,
    hold,
    onCancel: onCancel ?? onClose,
    onClose,
    open,
    question: editor.unsavedQuestion,
    unsaved: editor.unsaved,
    writing: editor.writing,
  });

  // The Create lesson's frame, over either view.
  const lessonBanner = seed.lesson ? (
    <LessonFrame
      download={download}
      id={seed.lesson}
      model={demoed ? ownStateOf(assistant) : undefined}
      onSkip={lesson.open ? () => discard.cancel() : undefined}
    />
  ) : null;

  const [scopeAction, setScopeAction] = useState<EditorAction | null>(null);
  const openScope = (action: EditorAction) => {
    Keyboard.dismiss();
    setScopeAction(action);
  };
  const { noun, verb } = editorTitle({
    kind: kinds.kind,
    sourceKind,
    sourceProvider: task?.provider,
  });
  const header = (
    <EditorHeader
      birthday={birthday !== undefined}
      editor={editor}
      onClose={discard.cancel}
      presentation={presentation}
      title={
        birthday
          ? 'Birthday'
          : editor.eventModel.isRecurring && kinds.mode === 'todo'
            ? capitalize(noun)
            : `${verb} ${capitalize(noun)}`
      }
    />
  );
  const kindControl = (
    <KindControl
      birthday={birthday !== undefined}
      editor={editor}
      onScope={openScope}
      sourceKind={sourceKind}
    />
  );
  const saveError = kinds.mode === 'todo' ? editor.taskModel.error : editor.eventModel.error;
  const form = (
    <EditorForm
      bare={presentation === 'route'}
      birthday={birthday}
      editor={editor}
      flipped={switcher.flipped}
      // Read words too (`busy`): the ones Ask opened the editor with are not the field's own (`held`).
      holds={editor.unsaved || quick.held || quick.busy}
      onScope={openScope}
      sourceKind={sourceKind}
      task={task}
      timeZone={timeZone}
    />
  );

  // The editor's route (`app/editor.tsx`), a page sheet at full height.
  if (presentation === 'route') {
    return (
      <View style={styles.route} testID={`editor-${shown}`}>
        <SwipeGuard guard={discard.guard} onAttempt={discard.swipe} />
        <View style={styles.sheetHeader}>{header}</View>
        <DraftPager editor={editor} />
        <SwitchAnchorContext value={switcher.anchors}>
          <View ref={switcher.frame} style={styles.route}>
            {assists && viewMounted(switcher.state, 'assistant') ? (
              <SwitchLayer state={switcher.state} style={switcher.assistantStyle} view="assistant">
                <AssistantView
                  banner={lessonBanner}
                  calendars={calendars}
                  canSay={quick.canSay}
                  demo={demo}
                  editor={editor}
                  note={seed.thread?.note}
                  notice={notice}
                  onEdit={() => switcher.flip('form', keyboard > 0)}
                  onPick={(words) => {
                    quick.pick(words);
                    setTyping(true);
                  }}
                  onReading={quick.say}
                  pending={quick.pending}
                  standIn={<ServerStandInNote assistant={assistant} />}
                  taskLists={taskLists}
                />
                {previewing ? <UseStepCard editor={editor} /> : null}
                {/* Why Save did nothing: the form shows it among its rows, and is not on screen here. */}
                {saveError ? (
                  <Text
                    accessibilityLiveRegion="assertive"
                    accessibilityRole="alert"
                    selectable
                    style={styles.formError}
                    testID="editor-error"
                  >
                    {saveError}
                  </Text>
                ) : null}
                <AssistantBar
                  demo={barDemo}
                  hasDrafts={drafts.length > 0}
                  micStyle={switcher.micStyle}
                  onTyping={setTyping}
                  previewing={previewing}
                  quick={quick}
                  startTyping={seed.quickAddText !== undefined}
                  status={status}
                  typing={typing}
                />
              </SwitchLayer>
            ) : null}
            {!assists || viewMounted(switcher.state, 'form') ? (
              <SwitchLayer state={switcher.state} style={switcher.formStyle} view="form">
                <FormView
                  assists={assists}
                  banner={lessonBanner}
                  contentStyle={switcher.formContentStyle}
                  editor={editor}
                  onTucked={setTucked}
                >
                  {kindControl}
                  <PreviewStatus editor={editor} />
                  {form}
                </FormView>
              </SwitchLayer>
            ) : null}
            {assists ? (
              <SwitchCapsule
                bottom={insets.bottom + PILL_GAP}
                listening={quick.handsFree}
                onPress={() =>
                  switcher.flip(shown === 'assistant' ? 'form' : 'assistant', keyboard > 0)
                }
                progress={switcher.progress}
                shown={capsuleShown({
                  demoBar: demoHoldsBar(barDemo, previewing),
                  keyboard,
                  previewing,
                  screenReader,
                  shown,
                  status,
                  tucked,
                  typing,
                })}
                target={shown === 'assistant' ? 'form' : 'assistant'}
              />
            ) : null}
          </View>
        </SwitchAnchorContext>
        <EditorScopePicker
          editor={editor}
          scopeAction={scopeAction}
          setScopeAction={setScopeAction}
        />
      </View>
    );
  }
  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible>
      {/* A page sheet sits below the status bar; the SafeAreaView adds no
          top inset there, and only wraps the header: the form's ScrollView
          runs to the bottom edge and pads its own content past the home
          indicator, so its last control is never clipped by a bottom inset
          while still reporting an on-screen frame — a tap there used to
          land on nothing (CI flows 08/16). */}
      <View style={styles.container}>
        <OwnSafeAreaView>
          {header}
          {kindControl}
        </OwnSafeAreaView>
        {form}
      </View>
    </Modal>
  );
}
