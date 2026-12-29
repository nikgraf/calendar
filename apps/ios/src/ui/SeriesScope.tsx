import type { useEventEditorModel, useTaskEditorModel } from '@calendar/app-state';
import {
  formatPlainTime,
  type RecurringScope,
  seriesConvertsAt,
  Temporal,
  type TodoKind,
} from '@calendar/core';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckRow, Glyph, LeadingSymbol, Section } from './GroupedList.tsx';
import { groupedGround, type ThemeColors, useStyles, useTheme } from './theme.ts';

type EventModel = ReturnType<typeof useEventEditorModel>;
type TaskModel = ReturnType<typeof useTaskEditorModel>;
export type ScopeAction = 'edit' | 'delete' | TodoKind;
const titles = {
  delete: 'Delete event',
  edit: 'Apply changes to',
  reminder: 'Convert to reminder',
  task: 'Convert to task',
};
const labels = {
  following: 'This and following events',
  instance: 'This event only',
  series: 'All events',
};
const scopes: ReadonlyArray<RecurringScope> = ['instance', 'following', 'series'];
const unsupported =
  'Reminders can’t keep this repeat schedule. Choose one event or keep the series on your calendar.';

function outcome(action: ScopeAction, scope: RecurringScope, model: EventModel) {
  const date = Temporal.PlainDate.from(model.date).toLocaleString('en-US', {
    day: 'numeric',
    month: 'short',
  });
  const time = model.isAllDay ? '' : ` at ${formatPlainTime(model.startTime)}`;
  const one = scope === 'instance';
  switch (action) {
    case 'edit':
    case 'delete':
      if (one) {
        return `Only the event on ${date}${time}`;
      }
      return scope === 'following'
        ? `From ${date} onward. Earlier events stay as they are.`
        : 'The entire series, including earlier events';
    case 'reminder':
      if (one) {
        return `One reminder due ${date}${time}. Other events stay on your calendar.`;
      }
      return model.repeatSummary
        ? `${model.repeatSummary}${time}. One repeating reminder replaces the series.`
        : 'Check the series schedule before converting.';
    case 'task':
      return `One task due ${date}. ${one ? 'Other events stay on your calendar.' : 'Replaces the entire series without repeats.'}${time ? ' The time won’t carry over.' : ''}`;
  }
}

export function ScopePicker({
  action,
  model,
  onCancel,
  onChoose,
  selected,
  unavailable = false,
}: {
  action: ScopeAction;
  model: EventModel;
  onCancel: () => void;
  onChoose: (scope: RecurringScope) => void;
  selected?: RecurringScope | undefined;
  unavailable?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const converting = action === 'reminder' || action === 'task';
  const event = model.existing;
  const blockedSeries =
    action === 'reminder' && (unavailable || (model.repeatLoaded && !model.repeatSummary));
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onCancel} style={styles.overlay}>
      <Pressable accessible={false} onPress={onCancel} style={StyleSheet.absoluteFill} />
      <View style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom) }]}>
        <ScrollView bounces={false} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.heading}>
            {titles[action]}
          </Text>
          {converting && model.scope === 'following' ? (
            <Text style={styles.hint}>You can only convert one event or the entire series.</Text>
          ) : null}
          <Section footer={blockedSeries ? unsupported : undefined} tight>
            {scopes.map((scope) => {
              if (
                !event ||
                (scope !== 'series' && !event.recurringEventId) ||
                (converting && !seriesConvertsAt(event, scope))
              ) {
                return null;
              }
              const blocked = scope === 'series' && blockedSeries;
              return (
                <CheckRow
                  checked={scope === selected}
                  disabled={blocked}
                  key={scope}
                  leading={
                    <LeadingSymbol
                      color={colors.text}
                      name={
                        scope === 'series'
                          ? 'repeat'
                          : scope === 'following'
                            ? 'arrow.right'
                            : 'calendar'
                      }
                    />
                  }
                  onPress={() => onChoose(scope)}
                  subtitle={blocked ? '' : outcome(action, scope, model)}
                  testID={`scope-${scope}`}
                  title={labels[scope]}
                />
              );
            })}
          </Section>
          <Pressable
            accessibilityRole="button"
            onPress={onCancel}
            style={styles.cancel}
            testID="scope-cancel"
          >
            <Text style={styles.button}>Cancel</Text>
          </Pressable>
        </ScrollView>
      </View>
    </View>
  );
}

function impact(action: TodoKind, model: TaskModel) {
  const all = model.convertScope === 'series';
  const effect = all ? 'Replaces the entire series.' : 'Other events stay on your calendar.';
  if (action === 'task') {
    return `${effect} Tasks keep the date only, without a time or repeats.`;
  }
  if (all && model.unsupportedSeries) {
    return unsupported;
  }
  const repeats = model.dated && model.repeatSummary;
  return `${repeats ? model.repeatSummary : 'One reminder'}. ${effect}`;
}

export function ScopeRow({
  action,
  disabled,
  model,
  onPress,
  task,
}: {
  action: 'edit' | TodoKind;
  disabled: boolean;
  model: EventModel;
  onPress: () => void;
  task: TaskModel;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const editing = action === 'edit';
  const scope = editing
    ? model.existing?.recurringEventId
      ? model.scope
      : 'series'
    : task.convertScope;
  if (!scope) {
    return null;
  }
  return (
    <Section footer={editing ? undefined : impact(action, task)} tight>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={onPress}
        style={styles.row}
        testID={editing ? 'event-scope' : 'conversion-scope'}
      >
        <Text style={styles.label}>{editing ? 'Apply to' : 'Replace'}</Text>
        <View style={styles.value}>
          <Text style={styles.selection}>{labels[scope]}</Text>
          <Glyph name="chevron.up.chevron.down" size={13} tintColor={colors['text-secondary']} />
        </View>
      </Pressable>
    </Section>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    button: { color: colors.text, fontSize: 17, fontWeight: '600' },
    cancel: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderRadius: 18,
      justifyContent: 'center',
      minHeight: 52,
      padding: 12,
    },
    content: { gap: 16, paddingHorizontal: 16, paddingTop: 22 },
    heading: { color: colors.text, fontSize: 20, fontWeight: '600', textAlign: 'center' },
    hint: { color: colors['text-secondary'], fontSize: 15, textAlign: 'center' },
    label: { color: colors.text, fontSize: 17 },
    overlay: {
      ...StyleSheet.absoluteFill,
      backgroundColor: '#00000055',
      justifyContent: 'flex-end',
    },
    row: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      justifyContent: 'space-between',
      minHeight: 52,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    selection: { color: colors['text-secondary'], flexShrink: 1, fontSize: 17 },
    sheet: {
      backgroundColor: groupedGround(colors),
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      maxHeight: '95%',
      overflow: 'hidden',
    },
    value: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: 6 },
  });
