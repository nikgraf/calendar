import {
  type BirthdayRowsEvent,
  listedBirthdayLead,
  type OpenBirthdayRow,
  stepBirthdayRows,
} from '@calendar/app-state';
import {
  BIRTHDAY_LEAD_DAYS,
  type BirthdayReminder,
  birthdayReminderTimeLabel,
  firstFreeBirthdayLead,
  isCustomBirthdayLead,
  leadDaysLabel,
  leadDaysShortLabel,
  nextFreeBirthdayLead,
  setBirthdayReminderTime,
} from '@calendar/core';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Chip } from './Chip.tsx';
import { dateFromParts, toTimeString } from './editSheetShared.ts';
import { ActionRow, ChipsRow, Glyph, Row, Rows, SwipeRow } from './GroupedList.tsx';
import { type ThemeColors, useStyles, useTheme } from './theme.ts';

/** − and + as one control: a day less, a day more. A side with nowhere to go is dimmed. */
function LeadStepper({
  onStep,
  steps,
  testIDPrefix,
}: {
  onStep: (leadDays: number) => void;
  /** The lead each side goes to; undefined where the range ends. */
  steps: { readonly less: number | undefined; readonly more: number | undefined };
  testIDPrefix: string;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const side = (kind: 'less' | 'more', target: number | undefined) => (
    <Pressable
      accessibilityLabel={kind === 'less' ? 'One day less' : 'One day more'}
      accessibilityRole="button"
      accessibilityState={{ disabled: target === undefined }}
      disabled={target === undefined}
      hitSlop={{ bottom: 8, top: 8 }}
      onPress={() => {
        if (target !== undefined) {
          onStep(target);
        }
      }}
      style={({ pressed }) => [
        styles.step,
        pressed && styles.stepPressed,
        target === undefined && styles.stepOff,
      ]}
      testID={`${testIDPrefix}-${kind}`}
    >
      <Glyph
        name={kind === 'less' ? 'minus' : 'plus'}
        size={15}
        tintColor={colors.text}
        weight="semibold"
      />
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      {side('less', steps.less)}
      <View style={styles.stepDivider} />
      {side('more', steps.more)}
    </View>
  );
}

/**
 * Birthday reminders as grouped-list rows. A row names its reminder and
 * its time; a tap opens it in place: the named leads as chips and Custom
 * (a stepper, a day at a time, up to eight weeks), the time, and Delete
 * Reminder spelled out. A swipe left deletes too. "Add Reminder" starts
 * a new one at the first named lead not taken and opens it. A lead holds
 * one reminder, so a chip another row has is dimmed and the stepper
 * skips the days that are taken. Shared by Settings (everyone, and one
 * person) and the birthday detail; `testIDPrefix` tells them apart.
 */
export function BirthdayReminderRows({
  onChange,
  reminders,
  testIDPrefix,
}: {
  onChange: (reminders: ReadonlyArray<BirthdayReminder>) => void;
  reminders: ReadonlyArray<BirthdayReminder>;
  testIDPrefix: string;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState<OpenBirthdayRow | null>(null);
  if (listedBirthdayLead(open, reminders) !== open) {
    // Render-phase state adjustment (the React "derive from props" pattern):
    // the open row went away (a save that failed, Use Default Reminders).
    setOpen(null);
  }
  // What a press does is `stepBirthdayRows`'s: the row left open, and a
  // list to save only when the press changed it.
  const act = (event: BirthdayRowsEvent) => {
    const step = stepBirthdayRows(open, reminders, event);
    setOpen(step.open);
    if (step.save) {
      onChange(step.save);
    }
  };
  const free = firstFreeBirthdayLead(reminders);
  const taken = (own: number, leadDays: number): boolean =>
    leadDays !== own && reminders.some((reminder) => reminder.leadDays === leadDays);
  return (
    <Rows>
      {reminders.flatMap(({ leadDays, time }) => {
        const label = leadDaysLabel(leadDays);
        const id = `${testIDPrefix}-${String(leadDays)}`;
        const isOpen = open?.leadDays === leadDays;
        const custom = isCustomBirthdayLead(leadDays) || (isOpen && open.custom);
        const move = (to: number, custom: boolean) =>
          act({ custom, from: leadDays, kind: 'moved', to });
        // A swipe deletes a closed row too.
        const remove = () => act({ kind: 'removed', leadDays });
        // A custom lead is a day or more: "On the day" is the named one.
        const less = nextFreeBirthdayLead(reminders, leadDays, -1);
        const row = (
          <SwipeRow
            accessibilityState={{ expanded: isOpen }}
            accessory={
              <Glyph
                name={isOpen ? 'chevron.up' : 'chevron.down'}
                size={13}
                tintColor={colors['border-strong']}
                weight="semibold"
              />
            }
            action={remove}
            actionLabel="Delete"
            actionTestID={`${id}-delete`}
            key={`${String(leadDays)}:row`}
            onPress={() => act({ kind: 'tapped', leadDays })}
            testID={id}
            title={label}
            value={birthdayReminderTimeLabel(time)}
          />
        );
        if (!isOpen) {
          return [row];
        }
        return [
          row,
          <ChipsRow key={`${String(leadDays)}:leads`} testID={`${id}-leads`}>
            {BIRTHDAY_LEAD_DAYS.map((lead) => (
              <Chip
                disabled={taken(leadDays, lead)}
                key={lead}
                label={lead === 0 ? leadDaysLabel(lead) : leadDaysShortLabel(lead)}
                onPress={() => move(lead, false)}
                selected={lead === leadDays && !custom}
                testID={`${id}-lead-${String(lead)}`}
              />
            ))}
            <Chip
              label="Custom"
              onPress={() => act({ kind: 'custom' })}
              selected={custom}
              testID={`${id}-lead-custom`}
            />
          </ChipsRow>,
          ...(custom
            ? [
                <Row
                  accessory={
                    <LeadStepper
                      onStep={(to) => move(to, true)}
                      steps={{
                        less: less === undefined || less < 1 ? undefined : less,
                        more: nextFreeBirthdayLead(reminders, leadDays, 1),
                      }}
                      testIDPrefix={id}
                    />
                  }
                  key={`${String(leadDays)}:custom`}
                  testID={`${id}-custom`}
                  title={label}
                />,
              ]
            : []),
          <Row
            accessory={
              <DateTimePicker
                accessibilityLabel={`${label}, time`}
                display="compact"
                mode="time"
                onValueChange={(_, picked) => {
                  onChange(setBirthdayReminderTime(reminders, leadDays, toTimeString(picked)));
                }}
                testID={`${id}-time`}
                value={dateFromParts('2026-01-01', time)}
              />
            }
            key={`${String(leadDays)}:time`}
            title="Time"
          />,
          <ActionRow
            key={`${String(leadDays)}:remove`}
            onPress={remove}
            testID={`${id}-remove`}
            title="Delete Reminder"
            tone="destructive"
          />,
        ];
      })}
      {free === undefined ? null : (
        <ActionRow
          onPress={() => act({ kind: 'added' })}
          testID={`${testIDPrefix}-add`}
          title="Add Reminder"
        />
      )}
    </Rows>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    step: {
      alignItems: 'center',
      height: 34,
      justifyContent: 'center',
      width: 46,
    },
    stepDivider: {
      alignSelf: 'center',
      backgroundColor: colors['border-strong'],
      height: 18,
      opacity: 0.5,
      width: StyleSheet.hairlineWidth,
    },
    stepOff: {
      opacity: 0.3,
    },
    stepper: {
      backgroundColor: colors.fill,
      borderRadius: 9,
      flexDirection: 'row',
    },
    stepPressed: {
      opacity: 0.5,
    },
  });
