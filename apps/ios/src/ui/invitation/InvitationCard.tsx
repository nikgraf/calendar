import { eventStartDay, useAnswerInvitation } from '@calendar/app-state';
import {
  answersInApp,
  type Invitation,
  invitationKey,
  invitationWhen,
  overlapLine,
  type RsvpResponse,
  type Temporal,
} from '@calendar/core';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BOX_FONT_SCALE, type ThemeColors, useStyles } from '../theme.ts';
import { canShowAppleEvent, showAppleEvent } from '../../appleCalendarClient.ts';
import { AnswerButtons, RespondButton } from './AnswerButtons.tsx';
import { type CardEvent, type CardMode, currentInvitation } from './invitationCard.ts';

const ENVELOPE = '✉︎';

/** "Thu, Dec 17": the day the way back returns to. */
const dayLabel = (day: Temporal.PlainDate): string =>
  day.toLocaleString('en-US', { day: 'numeric', month: 'short', weekday: 'short' });

/** "Anna Lee · Thu, Dec 17 · 2:00 PM – 3:00 PM · Repeats" */
const metaLine = (invitation: Invitation, timeZone: string): string =>
  [
    invitation.organizer,
    invitationWhen(invitation.event, timeZone),
    invitation.repeats ? 'Repeats' : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(' · ');

/**
 * The invitations awaiting a reply, at the top of the calendar while any
 * does: the soonest with who sent it, when, what it collides with, and
 * Accept, Maybe and Decline. "Show day" takes the calendar to its day,
 * where the card stays, short, with the way back to the day it came from;
 * the count steps to the next one and "See all" lists every one. Tapping
 * the title opens the event. Nothing is drawn while none waits.
 */
export function InvitationCard({
  days,
  dispatch,
  invitations,
  mode,
  onOpen,
  onShowDay,
  timeZone,
}: {
  /** The days on screen: on its own day the card is drawn short. */
  days: ReadonlyArray<Temporal.PlainDate>;
  dispatch: (event: CardEvent) => void;
  invitations: ReadonlyArray<Invitation>;
  mode: CardMode;
  onOpen: (invitation: Invitation) => void;
  /** Takes the calendar to the invitation's day (and back, given the day it left). */
  onShowDay: (day: Temporal.PlainDate, invitation?: Invitation) => void;
  timeZone: string;
}) {
  const styles = useStyles(makeStyles);
  const { answer, busy, error } = useAnswerInvitation();
  const current = currentInvitation(mode, invitations);
  if (!current) {
    return null;
  }
  // On to the next only once stored: a failure keeps the card where it
  // was, with the error under it.
  const respond = (invitation: Invitation, response: RsvpResponse) =>
    void answer(invitation, response).then((stored) => {
      if (stored) {
        dispatch({ kind: 'answered' });
      }
    });
  const keys = invitations.map(invitationKey);
  const position = `${String(keys.indexOf(invitationKey(current)) + 1)} of ${String(keys.length)}`;
  const failure = error ? (
    <Text style={styles.error} testID="invitation-error">
      {error}
    </Text>
  ) : null;

  if (mode.kind === 'all') {
    return (
      <View style={styles.card} testID="invitation-card">
        <View style={styles.top}>
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.label}>
            {ENVELOPE} {invitations.length === 1 ? 'Invitation' : 'Invitations'}
          </Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => dispatch({ kind: 'done' })}
            testID="invitations-done"
          >
            <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.link}>
              Done
            </Text>
          </Pressable>
        </View>
        <ScrollView style={styles.list}>
          {invitations.map((invitation) => (
            <View key={invitationKey(invitation)} style={styles.row} testID="invitation-row">
              {/* Its lines together; the row's gap is between them and the answers. */}
              <View>
                <Full
                  busy={busy}
                  invitation={invitation}
                  onOpen={onOpen}
                  onShowDay={() => onShowDay(eventStartDay(invitation.event, timeZone), invitation)}
                  timeZone={timeZone}
                />
              </View>
              <Answers
                busy={busy}
                invitation={invitation}
                onAnswered={() => dispatch({ kind: 'answered' })}
                respond={respond}
              />
            </View>
          ))}
        </ScrollView>
        {failure}
      </View>
    );
  }

  const day = eventStartDay(current.event, timeZone);
  const onItsDay =
    mode.kind === 'shown' &&
    mode.key === invitationKey(current) &&
    days.some((shown) => shown.equals(day));
  return (
    <View style={styles.card} testID="invitation-card">
      <View style={styles.top}>
        {onItsDay ? (
          <Pressable
            accessibilityLabel={`Back to ${dayLabel(mode.from)}`}
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => {
              onShowDay(mode.from);
              dispatch({ kind: 'back' });
            }}
            testID="invitation-back"
          >
            <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.link}>
              ‹ {dayLabel(mode.from)}
            </Text>
          </Pressable>
        ) : (
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.label}>
            {ENVELOPE} Invitation
          </Text>
        )}
        <View style={styles.topRight}>
          {keys.length > 1 ? (
            <Pressable
              accessibilityLabel={`${position}, next invitation`}
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => dispatch({ keys, kind: 'next' })}
              testID="invitation-next"
            >
              <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.label}>
                {position} ›
              </Text>
            </Pressable>
          ) : null}
          {keys.length > 1 && !onItsDay ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => dispatch({ kind: 'seeAll' })}
              testID="invitations-see-all"
            >
              <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.link}>
                See all
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {onItsDay ? (
        // The grid shows when it is and what is around it.
        <Pressable accessibilityRole="button" onPress={() => onOpen(current)}>
          <Text
            maxFontSizeMultiplier={BOX_FONT_SCALE}
            numberOfLines={1}
            style={styles.title}
            testID="invitation-title"
          >
            {ENVELOPE} {current.event.title}
            {current.organizer ? (
              <Text style={styles.titleMeta}> · {current.organizer}</Text>
            ) : null}
          </Text>
        </Pressable>
      ) : (
        <Full
          busy={busy}
          invitation={current}
          onOpen={onOpen}
          onShowDay={() => onShowDay(day, current)}
          timeZone={timeZone}
        />
      )}
      <View style={styles.answers}>
        <Answers
          busy={busy}
          invitation={current}
          onAnswered={() => dispatch({ kind: 'answered' })}
          respond={respond}
        />
      </View>
      {failure}
    </View>
  );
}

/**
 * An invitation's answers: Accept, Maybe and Decline for a Google one; for
 * an Apple calendar's, "Respond…", which opens Apple's view of it (none on
 * a build without that view). An answer given there comes back through
 * EventKit, and the list moves on.
 */
function Answers({
  busy,
  invitation,
  onAnswered,
  respond,
}: {
  busy: boolean;
  invitation: Invitation;
  onAnswered: () => void;
  respond: (invitation: Invitation, response: RsvpResponse) => void;
}) {
  if (answersInApp(invitation.event)) {
    return (
      <AnswerButtons
        disabled={busy}
        ground="fill"
        onAnswer={(response) => respond(invitation, response)}
        size="compact"
        testIDPrefix="invitation"
      />
    );
  }
  return canShowAppleEvent ? (
    <RespondButton
      disabled={busy}
      onPress={() =>
        void showAppleEvent(invitation.event).then((outcome) => {
          if (outcome === 'responded') {
            onAnswered();
          }
        })
      }
      size="compact"
      testID="invitation-respond"
    />
  ) : null;
}

/**
 * One invitation in full: its title (opens it), who sent it and when, what
 * it collides with, "Show day". Both are off with the answers (`busy`):
 * drawn after a short card, they come up where its answers were.
 */
function Full({
  busy,
  invitation,
  onOpen,
  onShowDay,
  timeZone,
}: {
  busy: boolean;
  invitation: Invitation;
  onOpen: (invitation: Invitation) => void;
  onShowDay: () => void;
  timeZone: string;
}) {
  const styles = useStyles(makeStyles);
  const overlap = overlapLine(invitation.overlaps);
  return (
    <>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => onOpen(invitation)}>
        <Text
          maxFontSizeMultiplier={BOX_FONT_SCALE}
          numberOfLines={2}
          style={styles.title}
          testID="invitation-title"
        >
          {invitation.event.title}
        </Text>
      </Pressable>
      <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.meta}>
        {metaLine(invitation, timeZone)}
      </Text>
      <View style={styles.more}>
        <Text maxFontSizeMultiplier={BOX_FONT_SCALE} numberOfLines={1} style={styles.overlap}>
          {overlap ?? ''}
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          hitSlop={10}
          onPress={onShowDay}
          testID="invitation-show-day"
        >
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.link}>
            Show day ›
          </Text>
        </Pressable>
      </View>
    </>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    answers: {
      marginTop: 10,
    },
    card: {
      backgroundColor: colors.fill,
      borderRadius: 16,
      marginBottom: 6,
      marginHorizontal: 12,
      paddingBottom: 12,
      paddingHorizontal: 14,
      paddingTop: 10,
    },
    error: {
      color: colors.danger,
      fontSize: 13,
      marginTop: 8,
    },
    label: {
      color: colors['text-secondary'],
      fontSize: 12,
      fontWeight: '500',
    },
    link: {
      color: colors.text,
      fontSize: 13,
      fontWeight: '600',
    },
    list: {
      // About three invitations; the list scrolls past them.
      maxHeight: 420,
    },
    meta: {
      color: colors['text-secondary'],
      fontSize: 13,
      lineHeight: 18,
    },
    more: {
      alignItems: 'baseline',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    overlap: {
      color: colors['text-secondary'],
      flexShrink: 1,
      fontSize: 13,
    },
    row: {
      gap: 8,
      paddingTop: 10,
    },
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '600',
      marginTop: 4,
    },
    titleMeta: {
      color: colors['text-secondary'],
      fontSize: 14,
      fontWeight: '400',
    },
    top: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    topRight: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 14,
    },
  });
