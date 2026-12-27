import {
  removeCalendarQuestion,
  useAccounts,
  useAction,
  useBackendMutations,
  useCalendars,
  useGuardedMutations,
  useMirrors,
  usePendingOpsRead,
} from '@calendar/app-state';
import { CALENDAR_PALETTE, isAppleCalendarAccount } from '@calendar/core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { type ThemeColors, useStyles } from '../theme.ts';
import { ActionRow, Footer, Row, Section, SettingsPage } from '../GroupedList.tsx';
import { askCalendarName, showCalendarFailure } from './calendarAlerts.ts';
import { useSettingsConnections } from './SettingsContext.tsx';

/**
 * One calendar: its name, which a tap changes for one of one's own; its
 * color, the 24 palette swatches in a grid, the current one ringed; and
 * deleting it, or unsubscribing from someone else's. A color syncs back to
 * Google (or EventKit); a calendar the Calendar app will not let us write
 * keeps its color, and says why.
 */
export function CalendarPage() {
  const { accountId, calendarId } = useLocalSearchParams<{
    accountId: string;
    calendarId: string;
  }>();
  const styles = useStyles(makeStyles);
  const accounts = useAccounts();
  const calendars = useCalendars();
  const guarded = useGuardedMutations();
  const { removeCalendar, renameCalendar } = useBackendMutations();
  const { addAccount } = useSettingsConnections();
  const mirrors = useMirrors();
  const pendingOps = usePendingOpsRead();
  const renaming = useAction();
  const router = useRouter();
  const calendar = calendars.find(
    (candidate) => candidate.accountId === accountId && candidate.id === calendarId,
  );
  const account = accounts.find((candidate) => candidate.id === accountId);

  if (!calendar) {
    return (
      <SettingsPage testID="settings-page-calendar">
        <Footer>This calendar is no longer on this iPhone.</Footer>
      </SettingsPage>
    );
  }
  // EventKit refuses to recolor a calendar it will not let us write.
  const readOnly = calendar.provider === 'apple' && calendar.accessRole === 'reader';
  const apple = account !== undefined && isAppleCalendarAccount(account);
  const footer = readOnly
    ? 'Calendar does not let Solunivo change this calendar, so its color stays as it is.'
    : apple
      ? 'The color changes in the Calendar app too.'
      : 'The color changes in Google Calendar too.';

  const signIn = () => void addAccount(account === undefined ? {} : { loginHint: account.email });
  const rename = (title: string) =>
    void renaming.run(async () => {
      try {
        await renameCalendar({ accountId, calendarId, title });
      } catch (error) {
        showCalendarFailure('Calendar Not Renamed', error, signIn);
      }
    });

  const { removal } = calendar;
  const question = removeCalendarQuestion({
    account,
    calendar,
    mirrors: mirrors.map((view) => view.definition),
    queue: pendingOps,
  });
  // Leaves the page at once, like removing an account: a failure is an alert, wherever it lands.
  const removeNow = () => {
    if (removal === undefined) {
      return;
    }
    router.back();
    removeCalendar({ accountId, calendarId, mode: removal }).catch((error: unknown) =>
      showCalendarFailure(
        removal === 'delete' ? 'Calendar Not Deleted' : 'Still Subscribed',
        error,
        signIn,
      ),
    );
  };
  const remove = () => {
    if (question === undefined) {
      return;
    }
    // A shown alert cannot update when the queue read lands, so it offers
    // the change only with the count already in it.
    Alert.alert(
      question.title,
      question.message,
      question.canRemove
        ? [
            { style: 'cancel', text: 'Cancel' },
            { onPress: removeNow, style: 'destructive', text: question.confirmLabel },
          ]
        : [{ style: 'cancel', text: 'OK' }],
    );
  };

  return (
    <SettingsPage testID="settings-page-calendar">
      <Stack.Screen options={{ title: calendar.summary }} />
      <Section
        footer={
          removal === 'delete'
            ? 'Tap the name to change it. Everyone the calendar is shared with sees the new one.'
            : undefined
        }
      >
        {removal === 'delete' ? (
          <Row
            accessibilityRole="button"
            disabled={renaming.busy}
            onPress={() =>
              askCalendarName({
                confirmLabel: 'Rename',
                current: calendar.summary,
                onName: rename,
                title: 'Rename Calendar',
              })
            }
            testID="calendar-rename"
            title="Name"
            value={calendar.summary}
          />
        ) : (
          <Row title="Name" value={calendar.summary} />
        )}
        <Row
          title="Account"
          value={apple ? (calendar.sourceTitle ?? 'On This iPhone') : (account?.email ?? '')}
        />
      </Section>
      <Section footer={footer} header="Color">
        <View
          accessibilityLabel="Calendar color"
          accessibilityRole="radiogroup"
          style={[styles.grid, readOnly && styles.disabled]}
        >
          {CALENDAR_PALETTE.map((hex, index) => {
            const selected = hex.toLowerCase() === calendar.colorHex.toLowerCase();
            return (
              <View key={hex} style={styles.cell}>
                <Pressable
                  accessibilityLabel={`Color ${String(index + 1)} of ${String(CALENDAR_PALETTE.length)}`}
                  accessibilityRole="radio"
                  accessibilityState={{ disabled: readOnly, selected }}
                  disabled={readOnly}
                  onPress={() =>
                    void guarded.setCalendarColor({
                      accountId: calendar.accountId,
                      calendarId: calendar.id,
                      colorHex: hex,
                    })
                  }
                  style={[styles.ring, selected && styles.ringSelected]}
                  testID={`calendar-swatch-${hex.slice(1)}${selected ? '-on' : ''}`}
                >
                  <View style={[styles.swatch, { backgroundColor: hex }]} />
                </Pressable>
              </View>
            );
          })}
        </View>
      </Section>
      {question ? (
        <Section>
          <ActionRow
            onPress={remove}
            testID="calendar-remove"
            title={`${question.confirmLabel}…`}
            tone="destructive"
          />
        </Section>
      ) : null}
    </SettingsPage>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    cell: {
      alignItems: 'center',
      paddingVertical: 6,
      width: '16.666%',
    },
    disabled: {
      opacity: 0.4,
    },
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      paddingHorizontal: 10,
      paddingVertical: 12,
    },
    ring: {
      alignItems: 'center',
      borderColor: 'transparent',
      borderRadius: 22,
      borderWidth: 2.5,
      height: 44,
      justifyContent: 'center',
      width: 44,
    },
    ringSelected: {
      borderColor: colors.text,
    },
    swatch: {
      borderRadius: 16,
      height: 32,
      width: 32,
    },
  });
