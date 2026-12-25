import {
  firstToTell,
  type MutationNotice,
  mutationNoticeText,
  useConflictAnnouncement,
  useGuardedMutations,
  useMutationNotice,
  usePendingOps,
  useRejectedChangesRead,
  useRejectedNotice,
  useTimeZones,
} from '@calendar/app-state';
import {
  describeConflict,
  isParkedOp,
  type RejectedChange,
  rejectedNoticeText,
  rejectionOutcome,
} from '@calendar/core';
import { type ReactNode, useEffect } from 'react';
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { askConflict } from './conflictAlert.ts';
import { useOpenRejected } from './rejectedDetails.ts';
import { type ThemeColors, useStyles } from './theme.ts';

/** The space between two notices, and between the stack and the edge it stands on. */
export const NOTICE_GAP = 8;

/**
 * VoiceOver reads `text` once it has finished what it is saying — it never
 * cuts a sentence off. A toast is gone in six seconds and never takes
 * focus, so without this a VoiceOver user would not learn it was there.
 */
export const announce = (text: string): void =>
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });

/**
 * A screen's notices, in one column that grows up from where it is
 * mounted: a failed write on top, a change Google rejected under it, and
 * `children` at the foot. The calendar puts the conflict banner there, the
 * desktop's order: the banner stays put while toasts come and go above it,
 * so it never moves under a finger.
 *
 * Every tab, Ask, Settings, a lesson, the setup and a fold's list mount
 * one, since a change can fail or be rejected while any of them is up. The
 * sheets that hold a draft (the editor, the pickers) have none: there it
 * would read as if the draft on screen had been discarded.
 *
 * Mount it as a flow child at the edge the notices should stand on: last
 * in a tab screen's SafeAreaView, whose content ends at the tab bar's top
 * edge, or right above a screen's own controls at the bottom (Ask's
 * question bar). It takes no room. `offset` lifts the column further:
 * over the home indicator in a modal.
 *
 * The anchor reaches a window's height up from that edge — its negative
 * margin cancels the height — and lets touches through, so the column
 * lies inside it. Under a zero-height anchor the notices were drawn but
 * missing from the accessibility tree (Maestro's hierarchy had none of
 * them): VoiceOver could not have reached them.
 */
export function NoticeStack({
  children,
  offset = NOTICE_GAP,
}: {
  children?: ReactNode;
  offset?: number;
}) {
  const styles = useStyles(makeStyles);
  const { height } = useWindowDimensions();
  return (
    <View pointerEvents="box-none" style={[styles.anchor, { height, marginTop: -height }]}>
      <View pointerEvents="box-none" style={[styles.stack, { bottom: offset }]}>
        <MutationNoticeToast />
        <RejectedToast />
        {children}
      </View>
    </View>
  );
}

const spoken = (notice: MutationNotice): string =>
  notice.detail ? `${mutationNoticeText(notice)} ${notice.detail}` : mutationNoticeText(notice);

/**
 * A failed fire-and-forget write (mutationGuard), or a drop the UI
 * refused; mirrors the desktop's. Every stack has one (hidden tabs stay
 * mounted), so a publish is spoken by whichever toast gets it first, and
 * only once.
 */
function MutationNoticeToast() {
  const styles = useStyles(makeStyles);
  const shown = useMutationNotice();
  useEffect(() => {
    if (shown && firstToTell('mutation', shown.id)) {
      announce(spoken(shown.value));
    }
  }, [shown]);
  if (!shown) {
    return null;
  }
  return (
    <View
      accessibilityLabel={spoken(shown.value)}
      accessible
      pointerEvents="none"
      style={[styles.toast, styles.error]}
      testID="mutation-toast"
    >
      <Text style={[styles.text, styles.onError]}>{mutationNoticeText(shown.value)}</Text>
      {shown.value.detail ? (
        <Text numberOfLines={2} style={[styles.detail, styles.onError]}>
          {shown.value.detail}
        </Text>
      ) : null}
    </View>
  );
}

/** What the toast says under its first line: where the one item is now; nothing for several. */
const outcomeOf = (changes: ReadonlyArray<RejectedChange>): string | undefined => {
  const [only] = changes;
  return changes.length === 1 && only !== undefined ? rejectionOutcome(only) : undefined;
};

/**
 * Google turned a queued change down for good (a 4xx), and the queue took
 * it back: which one, where the item is now, and a button to what it was
 * and why — Settings › Unsynced Changes, where it stays. The words can
 * be read past the toast's ten seconds there. Every stack has one, and it
 * is spoken once, as above.
 */
function RejectedToast() {
  const styles = useStyles(makeStyles);
  const { hide, shown } = useRejectedNotice(useRejectedChangesRead());
  const openRejected = useOpenRejected();
  const text = shown === null ? '' : rejectedNoticeText(shown.value);
  const outcome = shown === null ? undefined : outcomeOf(shown.value);
  const spokenText = outcome === undefined ? text : `${text} ${outcome}`;
  useEffect(() => {
    if (shown !== null && firstToTell('rejected', shown.id)) {
      announce(`${spokenText} Details are in Settings, under Unsynced Changes.`);
    }
    // The words change only with the notice, and each notice is told once.
  }, [shown, spokenText]);
  if (shown === null) {
    return null;
  }
  const [only] = shown.value;
  return (
    <View style={[styles.toast, styles.info, styles.withAction]} testID="rejected-toast">
      <View accessibilityLabel={spokenText} accessible style={styles.words}>
        <Text style={[styles.text, styles.onInfo, styles.leading]}>{text}</Text>
        {outcome === undefined ? null : (
          <Text style={[styles.detail, styles.onInfo, styles.leading]}>{outcome}</Text>
        )}
      </View>
      {openRejected === null ? null : (
        <Pressable
          accessibilityLabel="Details"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            hide();
            openRejected(shown.value.length === 1 ? only?.id : undefined);
          }}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          testID="rejected-toast-details"
        >
          <Text style={styles.actionLabel}>Details</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * A queued change Google refused with a 412 (the event changed there
 * first). Stays until resolved: tapping it asks keep-mine / take-theirs.
 * Parity with the desktop ConflictBanner, which words it the same way.
 * VoiceOver hears each change that parks once — on mount for what is
 * already parked, then each new one — not every re-render; the calendar
 * mounts the banner once.
 */
export function ConflictBanner() {
  const styles = useStyles(makeStyles);
  const parked = usePendingOps().filter(isParkedOp);
  const { resolveConflict } = useGuardedMutations();
  const { primary: timeZone } = useTimeZones();
  useConflictAnnouncement(parked, timeZone, announce);
  const first = parked[0];
  if (!first) {
    return null;
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => askConflict(first, resolveConflict, timeZone)}
      style={[styles.toast, styles.conflict]}
      testID="conflict-banner"
    >
      <Text style={styles.conflictText}>
        {describeConflict(first, timeZone).headline} Tap to choose a version
        {parked.length > 1 ? ` (+${String(parked.length - 1)} more)` : ''}.
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // A capsule in the canvas color on the inverted toast: a button's
    // face, so nobody has to guess that the toast leads somewhere.
    action: {
      alignItems: 'center',
      backgroundColor: colors.canvas,
      borderRadius: 18,
      justifyContent: 'center',
      minHeight: 36,
      paddingHorizontal: 14,
    },
    actionLabel: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '600',
    },
    anchor: {
      zIndex: 40,
    },
    conflict: {
      backgroundColor: colors.warning,
      borderColor: colors.warning,
      borderWidth: 1,
    },
    conflictText: {
      color: colors['on-warning'],
      fontSize: 13,
      textAlign: 'center',
    },
    detail: {
      fontSize: 11,
      marginTop: 2,
      textAlign: 'center',
    },
    error: {
      backgroundColor: colors.danger,
    },
    // Inverted against the canvas, like the desktop's.
    info: {
      backgroundColor: colors.text,
    },
    // Beside a button the words start at the leading edge.
    leading: {
      textAlign: 'left',
    },
    onError: {
      color: colors['on-danger'],
    },
    onInfo: {
      color: colors.canvas,
    },
    pressed: {
      opacity: 0.6,
    },
    stack: {
      alignItems: 'center',
      gap: NOTICE_GAP,
      left: 16,
      position: 'absolute',
      right: 16,
    },
    text: {
      fontSize: 13,
      textAlign: 'center',
    },
    toast: {
      borderRadius: 10,
      elevation: 4,
      maxWidth: '100%',
      paddingHorizontal: 16,
      paddingVertical: 8,
      shadowColor: '#000000',
      shadowOffset: { height: 2, width: 0 },
      shadowOpacity: 0.25,
      shadowRadius: 6,
    },
    withAction: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
      paddingRight: 8,
    },
    words: {
      flexShrink: 1,
    },
  });
