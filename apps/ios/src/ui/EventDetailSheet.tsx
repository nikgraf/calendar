import {
  eventReadout,
  RSVP_OPTIONS,
  secondTapOver,
  useAction,
  useAwaitingReply,
  useCurrentEvent,
  useEventEditorModel,
  useEventPlace,
  useTimeZones,
} from '@calendar/app-state';
import {
  answersInApp,
  availableItemKinds,
  type TaskListInfo,
  type TodoKind,
  type CalendarInfo,
  draftZoneRanges,
  type EventRecord,
  formatPlainTime,
  invitationOrganizer,
  nameAndAddress,
  type RecurringScope,
  Temporal,
  utcMsToPlainDate,
} from '@calendar/core';
import { useEffect, useEffectEvent, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { canShowAppleEvent, showAppleEvent } from '../appleCalendarClient.ts';
import { confirmEditorRequest } from './EventEditSheet.tsx';
import { AnswerButtons, RespondButton } from './invitation/AnswerButtons.tsx';
import { LocationMap } from './LocationMap.tsx';
import { Chevron, LeadingSymbol, Row, Rows } from './GroupedList.tsx';
import { ScopePicker } from './SeriesScope.tsx';
import { SheetButton } from './SheetButton.tsx';
import { BOX_FONT_SCALE, type ThemeColors, useEventTint, useStyles, useTheme } from './theme.ts';
import { ZoneLines } from './ZoneLines.tsx';

const STATUS_LABEL: Record<string, string> = {
  accepted: 'accepted',
  declined: 'declined',
  needsAction: 'no reply',
  tentative: 'maybe',
};

/**
 * The read-first view of an event: a tap on the grid opens it, and Edit
 * turns it into the editor in the same sheet — both are the editor
 * route's content (`EditorHost`), and the editor's Cancel turns it back.
 * It answers the quick questions without a form — when,
 * where, who, the meeting link, the notes — and carries the actions that
 * need no form: RSVP, conversion and deletion (with the series scope
 * when the event repeats).
 *
 * It follows its event, as the desktop inspector does: `event` is the
 * record as tapped, and the sheet shows the event as it is now — an edit
 * landing after it opened (a sync pass bringing another device's edit or
 * an agent's on the Mac) shows here, Edit and Convert start from it, and
 * an event that is gone closes the sheet. Everything shown is read from
 * that record (`eventReadout`); the editor model seeds its fields once,
 * when it mounts, and is here for the actions and their state (the scope,
 * the reply just given, an error).
 */
export function EventDetailSheet({
  calendars,
  event: opened,
  onClose,
  onConvert,
  onDeleted,
  onEdit,
  taskLists,
  timeZone,
}: {
  calendars: ReadonlyArray<CalendarInfo>;
  event: EventRecord;
  onClose: () => void;
  onConvert: (event: EventRecord, scope: RecurringScope, kind: TodoKind) => void;
  /** Delete went through, with this scope: the event is gone, and with a series' scope its siblings. */
  onDeleted: (scope: RecurringScope) => void;
  /** Opens the editor on the event as it is now. */
  onEdit: (event: EventRecord) => void;
  taskLists: ReadonlyArray<TaskListInfo>;
  timeZone: string;
}) {
  const styles = useStyles(makeStyles);
  const [event, setEvent] = useState(opened);
  const current = useCurrentEvent(event);
  if (current !== null && current !== event) {
    // Render-phase state adjustment (the React "derive from props" pattern).
    setEvent(current);
  }
  // Deleted (here, elsewhere, or a whole series): the last version seen
  // stays up until the sheet has gone. A read that failed is not "gone".
  const gone = current === null;
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (gone) {
      close();
    }
  }, [gone]);
  const model = useEventEditorModel({
    calendars,
    confirm: confirmEditorRequest,
    onClose: (scope) => onDeleted(scope ?? 'instance'),
    seed: { event, initialDate: Temporal.PlainDate.from(utcMsToPlainDate(event.startUtc)) },
    timeZone,
  });
  const { secondary: secondaryZones } = useTimeZones();
  const place = useEventPlace(event);
  const awaitingReply = useAwaitingReply();
  const { canRsvp, error, isRecurring, joinUrl, readOnly, respond, rsvp } = model;
  const { colors } = useTheme();
  const [action, setAction] = useState<TodoKind | 'delete' | null>(null);
  const available = availableItemKinds({ calendars, taskLists });
  const choose = (next: TodoKind | 'delete', scope: RecurringScope) => {
    setAction(null);
    if (next === 'delete') {
      void model.removeAt(scope);
    } else if (available.includes(next)) {
      onConvert(event, scope, next);
    }
  };
  const ask = (next: TodoKind | 'delete') =>
    isRecurring ? setAction(next) : choose(next, 'instance');
  // An invitation not answered yet, on the user's own calendar (a
  // coworker's lists the coworker as `self`): its answer moves up, under
  // the time.
  const awaiting = canRsvp && rsvp === 'needsAction' && awaitingReply(event);
  // Once answered it goes, and what follows it comes up under the finger:
  // for a moment nothing below the header takes a tap, or the second one of
  // a double tap would send another answer or join the meeting.
  const answered = useAction();
  // An Apple calendar's: answered in Apple's own view, EventKit cannot
  // write the reply (none on a build without that view).
  const awaitingInApple = canShowAppleEvent && !answersInApp(event) && awaitingReply(event);
  const organizer = invitationOrganizer(event);
  const { attendees, date, description, endTime, isAllDay, location, startTime, title } =
    eventReadout(event, timeZone);
  const calendar = calendars.find(
    (candidate) => candidate.accountId === event.accountId && candidate.id === event.calendarId,
  );
  const tint = useEventTint(calendar?.colorHex ?? '#4285f4');
  const day = Temporal.PlainDate.from(date).toLocaleString('en-US', {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
  });
  const zoneLines = draftZoneRanges(
    { date, endTime, isAllDay, startTime },
    timeZone,
    secondaryZones,
  );

  return (
    <View style={styles.container} testID="event-detail">
      <View style={styles.header}>
        <SheetButton ground="plain" label="Close" onPress={onClose} testID="event-detail-close" />
        <View style={styles.calendarPill}>
          <View style={[styles.dot, { backgroundColor: tint.edge }]} />
          <Text
            maxFontSizeMultiplier={BOX_FONT_SCALE}
            numberOfLines={1}
            style={styles.calendarName}
          >
            {calendar?.summary ?? 'Calendar'}
          </Text>
        </View>
        <SheetButton label="Edit" onPress={() => onEdit(event)} primary testID="event-edit" />
      </View>
      <ScrollView>
        {/* A view of its own throughout: one that comes and goes takes the map off and on. */}
        <View
          collapsable={false}
          pointerEvents={answered.busy ? 'none' : 'auto'}
          style={styles.content}
        >
          <Text selectable style={styles.title} testID="event-detail-title">
            {title}
          </Text>
          <View style={styles.section}>
            <Text style={styles.primaryLine}>{day}</Text>
            <Text style={styles.secondaryLine}>
              {isAllDay ? 'All day' : `${formatPlainTime(startTime)} – ${formatPlainTime(endTime)}`}
            </Text>
            {zoneLines ? <ZoneLines lines={zoneLines} textStyle={styles.secondaryLine} /> : null}
            {isRecurring ? (
              <Text style={styles.secondaryLine}>{model.repeatSummary || 'Repeating event'}</Text>
            ) : null}
          </View>
          {awaiting ? (
            // While unanswered, the answer is the first thing after the time.
            <View style={styles.section} testID="event-invitation">
              <Text style={styles.primaryLine}>
                {organizer ? `${organizer} invited you` : 'You are invited'}
              </Text>
              <AnswerButtons
                ground="canvas"
                onAnswer={(response) => {
                  void answered.run(secondTapOver);
                  void respond(response);
                }}
                testIDPrefix="rsvp"
              />
            </View>
          ) : null}
          {awaitingInApple ? (
            // The answer comes back as an EventKit change, and this block goes.
            <View style={styles.section} testID="event-invitation">
              <Text style={styles.primaryLine}>
                {organizer ? `${organizer} invited you` : 'You are invited'}
              </Text>
              <RespondButton onPress={() => void showAppleEvent(event)} testID="event-respond" />
            </View>
          ) : null}
          {readOnly ? (
            <Text style={styles.note} testID="event-read-only">
              This calendar is read-only.
            </Text>
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {joinUrl ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void Linking.openURL(joinUrl)}
              style={styles.joinButton}
              testID="event-join"
            >
              <Text style={styles.joinLabel}>Join meeting</Text>
            </Pressable>
          ) : null}
          {location ? (
            <View style={styles.section}>
              <Text style={styles.label}>LOCATION</Text>
              <Text selectable style={styles.primaryLine}>
                {location}
              </Text>
              <LocationMap place={place} variant="detail" />
            </View>
          ) : null}
          {attendees.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.label}>INVITEES</Text>
              {canRsvp && !awaiting ? (
                <View style={styles.chipRow}>
                  {RSVP_OPTIONS.map((option) => {
                    const active = rsvp === option.value;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        key={option.value}
                        onPress={() => void respond(option.value)}
                        style={[styles.chip, active && styles.chipActive]}
                        testID={`rsvp-${option.value}`}
                      >
                        <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              {attendees.map((attendee) => {
                const { address, name } = nameAndAddress(attendee);
                return (
                  <View key={attendee.email} style={styles.attendeeRow}>
                    <View style={styles.attendeeName}>
                      <Text numberOfLines={1} selectable style={styles.primaryLine}>
                        {name ?? address}
                      </Text>
                      {name ? (
                        <Text
                          ellipsizeMode="middle"
                          numberOfLines={1}
                          selectable
                          style={styles.secondaryLine}
                        >
                          {address}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={styles.secondaryLine}>
                      {STATUS_LABEL[attendee.responseStatus]}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}
          {description ? (
            <View style={styles.section}>
              <Text style={styles.label}>NOTES</Text>
              <Text selectable style={styles.primaryLine} testID="event-detail-notes">
                {description}
              </Text>
            </View>
          ) : null}
          {readOnly ? null : (
            <View style={styles.actions}>
              <View style={styles.group}>
                <Rows first>
                  <Row
                    accessory={available.includes('reminder') ? <Chevron /> : null}
                    disabled={!available.includes('reminder')}
                    leading={<LeadingSymbol color={colors.text} name="bell" />}
                    onPress={() => ask('reminder')}
                    subtitle={
                      !available.includes('reminder')
                        ? 'Connect a writable list in Settings → On This iPhone → Reminders.'
                        : reminderHint(model.repeatSummary, isRecurring, isAllDay, startTime)
                    }
                    testID="event-convert-reminder"
                    title="Convert to reminder"
                  />
                  <Row
                    accessory={available.includes('task') ? <Chevron /> : null}
                    disabled={!available.includes('task')}
                    leading={<LeadingSymbol color={colors.text} name="checkmark.square" />}
                    onPress={() => ask('task')}
                    subtitle={
                      !available.includes('task')
                        ? 'Connect a Google account with Tasks in Settings.'
                        : isRecurring
                          ? 'Due date only, no repeats'
                          : 'Due date only'
                    }
                    testID="event-convert-task"
                    title="Convert to task"
                  />
                </Rows>
              </View>
              <View style={styles.group}>
                <Rows first>
                  <Row
                    leading={<LeadingSymbol color={colors.danger} name="trash" />}
                    onPress={() => ask('delete')}
                    testID="event-delete"
                    title="Delete event"
                    tone="destructive"
                  />
                </Rows>
              </View>
            </View>
          )}
        </View>
      </ScrollView>
      {action && !readOnly ? (
        <ScopePicker
          action={action}
          model={model}
          onCancel={() => setAction(null)}
          onChoose={(scope) => choose(action, scope)}
        />
      ) : null}
    </View>
  );
}

function reminderHint(summary: string, repeating: boolean, allDay: boolean, start: string) {
  const time = allDay ? '' : ` at ${formatPlainTime(start)}`;
  if (!repeating) {
    return allDay ? 'Due on the event date' : `Due${time}`;
  }
  return summary
    ? `Once or ${summary.charAt(0).toLowerCase()}${summary.slice(1)}${time}`
    : 'Choose which events to replace';
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    actions: {
      gap: 10,
      marginTop: 8,
    },
    attendeeName: {
      flexShrink: 1,
    },
    attendeeRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      paddingVertical: 2,
    },
    calendarName: {
      color: colors['text-secondary'],
      flexShrink: 1,
      fontSize: 13,
    },
    calendarPill: {
      alignItems: 'center',
      flex: 1,
      flexDirection: 'row',
      gap: 6,
      justifyContent: 'center',
    },
    chip: {
      backgroundColor: colors.fill,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    chipActive: {
      backgroundColor: colors.primary,
    },
    chipLabel: {
      color: colors['text-secondary'],
      fontSize: 14,
    },
    chipLabelActive: {
      color: colors['on-primary'],
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    container: {
      backgroundColor: colors.canvas,
      flex: 1,
    },
    content: {
      gap: 18,
      padding: 16,
      paddingBottom: 48,
    },
    dot: {
      borderRadius: 5,
      height: 10,
      width: 10,
    },
    error: {
      color: colors.danger,
      fontSize: 13,
    },
    group: { backgroundColor: colors.fill, borderRadius: 18, overflow: 'hidden' },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    joinButton: {
      alignItems: 'center',
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 12,
    },
    joinLabel: {
      color: colors['on-primary'],
      fontSize: 16,
      fontWeight: '600',
    },
    label: {
      color: colors['text-secondary'],
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.4,
    },
    note: {
      backgroundColor: colors.fill,
      borderRadius: 8,
      color: colors['text-secondary'],
      fontSize: 14,
      padding: 10,
    },
    primaryLine: {
      color: colors.text,
      fontSize: 16,
    },
    secondaryLine: {
      color: colors['text-secondary'],
      fontSize: 14,
    },
    section: {
      gap: 4,
    },
    title: {
      color: colors.text,
      fontSize: 24,
      fontWeight: '700',
    },
  });
