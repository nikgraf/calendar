import {
  FORM_DRAFT_ID,
  useGuardedMutations,
  useBackendInvalidations,
  useCalendarNavigation,
  useCalendars,
  useDraftPreviews,
  useEventsInRangeStable,
  useListColorLookup,
  useOnDraftReveal,
  useOverdueTasksStable,
  useSetupNeeded,
  useBirthdaysInRangeStable,
  useEventReadOnlyLookup,
  useTaskReadOnlyLookup,
  useTasksInRangeStable,
  useTimeZones,
  useToday,
  useUpdateViewPreferences,
  useNewEventSettings,
  useViewPreferences,
  type CalendarViewKind,
  eventStartDay,
  useInvitations,
} from '@calendar/app-state';
import {
  DAY_SWIPE_BUFFER,
  type Invitation,
  invitationKey,
  isNonEmpty,
  makeColorLookup,
  Temporal,
  toZonedDateTime,
  TWO_DAY_SWIPE_BUFFER,
  utcMsToPlainDate,
  WEEK_SWIPE_BUFFER,
  weekStart,
} from '@calendar/core';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { MenuView } from '@expo/ui/community/menu';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  type AccessibilityActionEvent,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { OwnSafeAreaView } from './OwnSafeAreaView.ts';
import { startAssistantModel } from '../assistantRuntime.ts';
import { startParakeet } from '../parakeetRuntime.ts';
import { kickSync, runLocalNotifications, startSync, subscribeInvalidations } from '../backend.ts';
import { registerBackgroundRefresh } from '../backgroundTask.ts';
import { sendInvitationAnswers } from '../invitationAnswers.ts';
import type { StartupFailureText } from '../startupFailureText.ts';
import { markLaunch } from '../launchTiming.ts';
import { useOnboardingEnabled } from '../onboarding.ts';
import { setSetupPhase } from '../settingsCodeInbox.ts';
import { AccountButton } from './AccountButton.tsx';
import { AddButton } from './AddButton.tsx';
import { AgendaView } from './AgendaView.tsx';
import { DayTimeline } from './DayTimeline.tsx';
import { LoadingOrb } from './LoadingOrb.tsx';
import { useEditorHost } from './EditorHost.tsx';
import { GettingStartedCard } from './GettingStartedCard.tsx';
import { InvitationCard } from './invitation/InvitationCard.tsx';
import { cardReducer, INITIAL_CARD } from './invitation/invitationCard.ts';
import { useInvitationRequests } from './invitation/invitationRequests.ts';
import { MonthGrid } from './MonthGrid.tsx';
import { StartupFailure } from './StartupFailure.tsx';
import {
  ConflictBanner,
  DroppedToast,
  MutationNoticeToast,
  NOTICE_GAP,
  NoticeStack,
} from './Toast.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';
import { WeekStrip } from './WeekStrip.tsx';

/** The view menu's entries, in order. */
const VIEWS: ReadonlyArray<{ readonly id: CalendarViewKind; readonly label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'twoDay', label: '2 Days' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'agenda', label: 'Agenda' },
];
const isViewKind = (value: string): value is CalendarViewKind =>
  VIEWS.some((entry) => entry.id === value);

/**
 * Sync, invalidations and background refresh start here, whatever the
 * zones; the calendar itself waits for the device-local time zones so its
 * first frame is already in the primary zone (a frame in the device zone
 * followed by a re-layout would, near midnight with a distant primary,
 * also seed the focused day and "today" with the wrong date). A backend
 * that did not start (a database another build migrated) would leave
 * those reads unanswered for good, so its failure shows here instead.
 */
export function CalendarScreen() {
  const styles = useStyles(makeStyles);
  const [failure, setFailure] = useState<StartupFailureText | null>(null);
  useBackendInvalidations(subscribeInvalidations);
  useEffect(() => {
    // startSync never rejects: it answers the failure, or null.
    void startSync().then(setFailure);
    registerBackgroundRefresh();
    // The Assistant's model: picked up where the last launch left it. The
    // Create lesson, Settings › Assistant and the Assistant's notice offer
    // the download.
    startAssistantModel();
    startParakeet();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        kickSync();
        runLocalNotifications();
        void sendInvitationAnswers();
      }
    });
    return () => subscription.remove();
  }, []);
  useFirstRun();
  const zones = useTimeZones();
  const prefs = useViewPreferences();
  // Read with them, so an editor finds the default calendar as it opens.
  const newEvents = useNewEventSettings();
  if (failure !== null) {
    return (
      <OwnSafeAreaView style={styles.safeArea}>
        <StartupFailure failure={failure} />
      </OwnSafeAreaView>
    );
  }
  if (!zones.loaded || prefs === null || newEvents === null) {
    // The first read starts the backend (the database, its migrations):
    // usually quicker than the orb's delay, so it seldom shows.
    return (
      <OwnSafeAreaView style={styles.safeArea}>
        <LoadingOrb label="Opening your calendar…" />
      </OwnSafeAreaView>
    );
  }
  return (
    <CalendarBody
      initialView={prefs.lastView ?? 'day'}
      primary={zones.primary}
      secondary={zones.secondary}
    />
  );
}

/**
 * The first run, decided once per launch from the first read of the
 * accounts and the onboarding state: nothing connected and the setup
 * never ran puts the setup modal up over the calendar. Decided then and
 * only then — a Skip is not met again on the next read, and removing the
 * last account later (in Settings) does not bring it up mid-session. Off under
 * EXPO_PUBLIC_CALENDAR_ONBOARDING=off.
 */
const useFirstRun = () => {
  const router = useRouter();
  const enabled = useOnboardingEnabled();
  const due = useSetupNeeded();
  const decided = useRef(false);
  useEffect(() => {
    // No setup on the way: a settings code waiting in the inbox (opened
    // from the Camera app at launch) goes to Settings › Read Code now.
    if (!enabled) {
      setSetupPhase('closed', router);
      return;
    }
    if (due === null || decided.current) {
      return;
    }
    decided.current = true;
    if (due) {
      setSetupPhase('opening');
      router.push('/setup');
    } else {
      setSetupPhase('closed', router);
    }
  }, [due, enabled, router]);
};

function CalendarBody({
  initialView,
  primary: timeZone,
  secondary: secondaryZones,
}: {
  initialView: CalendarViewKind;
  primary: string;
  secondary: ReadonlyArray<string>;
}) {
  const styles = useStyles(makeStyles);
  const {
    buffer,
    days,
    focused,
    goToDay,
    goToday,
    jump,
    onMonthWeeks,
    panByDays,
    range,
    setFocused,
    showMonth,
    step,
    switchView,
    title,
    view,
  } = useCalendarNavigation({
    dayBuffer: DAY_SWIPE_BUFFER,
    initialView,
    timeZone,
    titleStyle: 'compact',
    twoDayBuffer: TWO_DAY_SWIPE_BUFFER,
    weekBuffer: WEEK_SWIPE_BUFFER,
  });
  const host = useEditorHost();
  const updatePrefs = useUpdateViewPreferences();
  /** The view is device taste: it persists, and the app reopens on it. */
  const changeView = (next: CalendarViewKind) => {
    switchView(next);
    updatePrefs({ lastView: next });
  };

  // Stable variant: keeps the previous days' events while a new range loads,
  // so swiping never flashes an empty grid.
  const events = useEventsInRangeStable(range.startUtc, range.endUtc);
  // Tasks use date bounds even when a reminder also carries a due time.
  const tasks = useTasksInRangeStable(
    utcMsToPlainDate(range.startUtc),
    utcMsToPlainDate(range.endUtc),
  );
  const birthdays = useBirthdaysInRangeStable(
    utcMsToPlainDate(range.startUtc),
    utcMsToPlainDate(range.endUtc),
  );
  // Open tasks due before today are drawn on today, whatever the window.
  const today = useToday(timeZone);
  const overdue = useOverdueTasksStable(today);
  const mutations = useGuardedMutations();
  const isTaskReadOnly = useTaskReadOnlyLookup();
  const isEventReadOnly = useEventReadOnlyLookup();
  const listColorOf = useListColorLookup();
  const calendars = useCalendars();
  useEffect(() => {
    markLaunch('calendar');
  }, []);

  const colorOf = useMemo(() => makeColorLookup(calendars), [calendars]);

  // The invitations awaiting a reply: a card at the top of the calendar,
  // which can take it to an invitation's day and back.
  const invitations = useInvitations(timeZone);
  const [cardMode, dispatchCard] = useReducer(cardReducer, INITIAL_CARD);
  const showInvitationDay = (day: Temporal.PlainDate, invitation?: Invitation) => {
    if (invitation) {
      dispatchCard({ from: focused, key: invitationKey(invitation), kind: 'show' });
    }
    goToDay(day);
  };
  // A tapped invitation notification: its day, with the card on it.
  useInvitationRequests(({ answerEventId, event }) => {
    dispatchCard({ from: focused, key: invitationKey({ answerEventId, event }), kind: 'show' });
    goToDay(eventStartDay(event, timeZone));
  });
  const shownInvitation =
    cardMode.kind === 'shown'
      ? invitations.find((invitation) => invitationKey(invitation) === cardMode.key)
      : undefined;
  const card =
    invitations.length > 0 ? (
      <InvitationCard
        days={days}
        dispatch={dispatchCard}
        invitations={invitations}
        mode={cardMode}
        onOpen={(invitation) => host.openEvent(invitation.event)}
        onShowDay={showInvitationDay}
        timeZone={timeZone}
      />
    ) : null;

  // The editor's sheet covers the calendar, so its drafts are not drawn
  // here (the desktop's grid draws them). The calendar still follows the
  // editor — to its focused draft's day (the draft atoms, shared with the
  // desktop) and, below, to its hour — so what was saved is in view once
  // the sheet has gone.
  const draftPreviews = useDraftPreviews();
  useOnDraftReveal(goToDay);
  // The focused timed draft's start, for the grid to scroll to — read off
  // the draft itself: a repeating draft's first occurrence in the loaded
  // range moves as the calendar pages. An event draft of the thread's only:
  // not a to-do, nor the form of an editor no phrase has reached yet.
  const focusedDraft = draftPreviews.find(
    (draft) =>
      draft.focused &&
      !draft.isAllDay &&
      draft.kind === 'draft' &&
      draft.item === 'event' &&
      draft.id !== FORM_DRAFT_ID,
  );
  // Else an invitation whose day the card went to: its hour.
  const shownStart =
    shownInvitation === undefined || shownInvitation.event.isAllDay
      ? undefined
      : toZonedDateTime(shownInvitation.event.startUtc, timeZone);
  const revealMinute =
    focusedDraft !== undefined
      ? Number(focusedDraft.startTime.slice(0, 2)) * 60 + Number(focusedDraft.startTime.slice(3, 5))
      : shownStart === undefined
        ? undefined
        : shownStart.hour * 60 + shownStart.minute;
  const revealKey =
    focusedDraft !== undefined
      ? `${focusedDraft.id}|${focusedDraft.date}|${focusedDraft.startTime}`
      : shownInvitation === undefined || shownStart === undefined
        ? undefined
        : `invitation|${invitationKey(shownInvitation)}|${String(shownInvitation.event.startUtc)}`;

  // Day view: the focused day's Monday week as a date picker. The two-day
  // and week views draw their own headers inside the timeline, panning
  // with the columns.
  const stripDays = useMemo(() => {
    const start = weekStart(focused);
    return Array.from({ length: 7 }, (_, index) => start.add({ days: index }));
  }, [focused]);
  // What a step moves by: the chevrons' in Month and Agenda, the title's
  // VoiceOver actions in the timeline views.
  const unit =
    view === 'month'
      ? 'month'
      : view === 'week'
        ? 'week'
        : view === 'twoDay'
          ? '2 days'
          : view === 'agenda'
            ? '2 weeks'
            : 'day';
  const hasChevrons = view === 'month' || view === 'agenda';
  // The timeline views page by a swipe, which VoiceOver keeps for moving
  // focus: their title offers the chevrons' steps as actions instead.
  const titleActions = hasChevrons
    ? undefined
    : [
        { label: `Previous ${unit}`, name: 'previous' },
        { label: `Next ${unit}`, name: 'next' },
      ];
  const onTitleAction = (event: AccessibilityActionEvent) => {
    const { actionName } = event.nativeEvent;
    if (actionName === 'previous') {
      step(-1);
    } else if (actionName === 'next') {
      step(1);
    }
  };
  const viewLabel = VIEWS.find((entry) => entry.id === view)?.label ?? 'Day';

  return (
    <OwnSafeAreaView style={styles.safeArea} testID="calendar-screen">
      <StatusBar style="auto" />
      <View style={styles.header}>
        {/* A View, not the Text, carries the actions: VoiceOver reads a
            Text through a stand-in element that takes its label and role
            but none of its actions. */}
        <View
          accessibilityActions={titleActions}
          accessibilityLabel={title}
          accessibilityRole="header"
          accessible
          onAccessibilityAction={titleActions ? onTitleAction : undefined}
          style={styles.titleBox}
          testID="day-title"
        >
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} numberOfLines={1} style={styles.title}>
            {title}
          </Text>
        </View>
        <View style={styles.headerActions}>
          {/* Icon-only buttons: VoiceOver read the glyphs ("‹") without labels.
              The header is a bar: its text stops at BOX_FONT_SCALE, and at
              the accessibility sizes a long press shows a button enlarged
              in the Large Content Viewer, as on the system's bars. The
              chevrons show only where nothing else pages: the timeline
              views swipe. Today shows in every view, before the view menu,
              and all of them take the view menu's filled look. */}
          {hasChevrons ? (
            <Pressable
              accessibilityLabel={`Previous ${unit}`}
              accessibilityLargeContentTitle={`Previous ${unit}`}
              accessibilityRole="button"
              accessibilityShowsLargeContentViewer
              onPress={() => step(-1)}
              style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
              testID="nav-prev"
            >
              <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.headerButtonLabel}>
                ‹
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLargeContentTitle="Today"
            accessibilityRole="button"
            accessibilityShowsLargeContentViewer
            onPress={goToday}
            style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
            testID="today"
          >
            <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.headerButtonLabel}>
              Today
            </Text>
          </Pressable>
          {hasChevrons ? (
            <Pressable
              accessibilityLabel={`Next ${unit}`}
              accessibilityLargeContentTitle={`Next ${unit}`}
              accessibilityRole="button"
              accessibilityShowsLargeContentViewer
              onPress={() => step(1)}
              style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
              testID="nav-next"
            >
              <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.headerButtonLabel}>
                ›
              </Text>
            </Pressable>
          ) : null}
          {/* The view menu: Day · 2 Days · Week · Month · Agenda, the current one checked. */}
          <MenuView
            actions={VIEWS.map((entry) => ({
              id: entry.id,
              state: view === entry.id ? 'on' : 'off',
              title: entry.label,
            }))}
            onPressAction={({ nativeEvent }) => {
              if (isViewKind(nativeEvent.event)) {
                changeView(nativeEvent.event);
              }
            }}
            title="View"
          >
            <Pressable
              accessibilityLabel={`View: ${viewLabel}`}
              accessibilityRole="button"
              style={styles.headerButton}
              testID="view-menu"
            >
              <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.headerButtonLabel}>
                {viewLabel} ▾
              </Text>
            </Pressable>
          </MenuView>
          {/* Settings, with the unsynced count as its badge (the ambient
              counterpart of the desktop sidebar's SyncStatus). */}
          <AccountButton />
        </View>
      </View>

      {/* Getting started, between the header and the view, until it leaves. */}
      <GettingStartedCard timeZone={timeZone} />

      {view === 'month' || view === 'agenda' ? card : null}
      {view === 'month' ? (
        <MonthGrid
          birthdays={birthdays}
          colorOf={colorOf}
          events={events}
          focused={focused}
          jump={jump}
          listColorOf={listColorOf}
          onSelectDay={(date) => {
            setFocused(date);
            changeView('day');
          }}
          onShowMonth={showMonth}
          onWeeks={onMonthWeeks}
          overdue={overdue}
          tasks={tasks}
          timeZone={timeZone}
          today={today}
        />
      ) : view === 'agenda' ? (
        <AgendaView
          birthdays={birthdays}
          colorOf={colorOf}
          days={days}
          events={events}
          onBirthdayPress={host.openBirthday}
          onEventPress={host.openEvent}
          onTaskPress={host.openTask}
          onToggleTask={(task) =>
            void mutations.completeTask({
              accountId: task.accountId,
              status: task.status === 'completed' ? 'needsAction' : 'completed',
              taskId: task.id,
              taskListId: task.listId,
            })
          }
          overdue={overdue}
          tasks={tasks}
          timeZone={timeZone}
          today={today}
        />
      ) : (
        <>
          {view === 'day' ? (
            <WeekStrip
              days={stripDays}
              onSelect={setFocused}
              selected={focused}
              timeZone={timeZone}
            />
          ) : null}
          {card}
          {isNonEmpty(days) ? (
            <DayTimeline
              birthdays={birthdays}
              buffer={buffer}
              colorOf={colorOf}
              days={days}
              events={events}
              isEventReadOnly={isEventReadOnly}
              isTaskReadOnly={isTaskReadOnly}
              listColorOf={listColorOf}
              onBirthdayPress={host.openBirthday}
              onCreateAllDay={(first, last) =>
                host.editEvent({
                  initialAllDay: { endDate: last.toString() },
                  initialDate: first,
                })
              }
              onCreateSlot={(date, times) =>
                host.editEvent({ initialDate: date, initialTimes: times })
              }
              onEventPress={host.openEvent}
              onFoldPress={host.openTaskFold}
              onNavigate={panByDays}
              onSelectDay={(day) => {
                setFocused(day);
                changeView('day');
              }}
              onTaskPress={host.openTask}
              onToggleTask={(task) =>
                void mutations.completeTask({
                  accountId: task.accountId,
                  status: task.status === 'completed' ? 'needsAction' : 'completed',
                  taskId: task.id,
                  taskListId: task.listId,
                })
              }
              overdue={overdue}
              revealKey={revealKey}
              revealMinute={revealMinute}
              secondaryZones={secondaryZones}
              selected={focused}
              tasks={tasks}
              timeZone={timeZone}
              today={today}
            />
          ) : null}
        </>
      )}

      {/* A new event on the day being viewed. */}
      <AddButton onPress={() => host.openNew({ focused, kind: 'event' })} />
      {/* The notices stand on the same row: above the tab bar, which "+"
          hangs into. */}
      <NoticeStack offset={NOTICE_GAP}>
        <MutationNoticeToast />
        <DroppedToast />
        <ConflictBanner />
      </NoticeStack>
    </OwnSafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    headerActions: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 6,
    },
    // Today, the chevrons and the view menu share one filled look. No
    // margin: SDK 57's menu sized itself to the trigger and dropped the
    // trigger's margin, and @expo/ui 58 takes it off the trigger's own
    // width instead, which cut "▾" short. The row's gap spaces them.
    headerButton: {
      backgroundColor: colors.fill,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    headerButtonLabel: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    pressed: {
      opacity: 0.6,
    },
    safeArea: {
      backgroundColor: colors.canvas,
      flex: 1,
    },
    title: {
      color: colors.text,
      fontSize: 20,
      fontWeight: '700',
    },
    titleBox: {
      flex: 1,
    },
  });
