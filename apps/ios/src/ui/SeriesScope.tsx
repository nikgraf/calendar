import type { useEventEditorModel, useTaskEditorModel } from '@calendar/app-state';
import { type RecurringScope, seriesConvertsAt, type TodoKind } from '@calendar/core';
import { ActionSheetIOS, Pressable, StyleSheet, Text, View } from 'react-native';
import { Glyph, Section } from './GroupedList.tsx';
import { type ThemeColors, useStyles, useTheme } from './theme.ts';

type EventModel = ReturnType<typeof useEventEditorModel>;
type TaskModel = ReturnType<typeof useTaskEditorModel>;
export type ScopeAction = 'edit' | 'delete' | TodoKind;
const labels = {
  following: 'This and following events',
  instance: 'This event only',
  series: 'Entire series',
};
const buttons = {
  following: 'This and Following Events',
  instance: 'This Event Only',
  series: 'Entire Series',
};
const scopes: ReadonlyArray<RecurringScope> = ['instance', 'following', 'series'];
const unsupported = 'Reminders can’t keep this repeat schedule.';

/** A deliberate change to None is a valid one-off reminder. */
export const unsupportedRepeat = (model: EventModel) =>
  !model.changedRule && model.repeatLoaded && !model.repeatSummary;

/** The sheet only chooses dates. The editor previews the result before Convert. */
export function showScopeSheet({
  action,
  model,
  onChoose,
  unavailable = false,
}: {
  action: ScopeAction;
  model: EventModel;
  onChoose: (scope: RecurringScope) => void;
  unavailable?: boolean;
}) {
  const event = model.existing;
  if (!event) {
    return;
  }
  const converting = action === 'reminder' || action === 'task';
  const choices = scopes.filter((scope) =>
    converting ? seriesConvertsAt(event, scope) : scope === 'series' || !!event.recurringEventId,
  );
  const blocked = action === 'reminder' && (unavailable || unsupportedRepeat(model));
  const message = blocked
    ? unsupported
    : converting && model.scope === 'following'
      ? 'You can only convert one event or the entire series.'
      : undefined;
  ActionSheetIOS.showActionSheetWithOptions(
    {
      cancelButtonIndex: choices.length,
      disabledButtonIndices: blocked ? [choices.indexOf('series')] : [],
      ...(message ? { message } : {}),
      options: [...choices.map((scope) => buttons[scope]), 'Cancel'],
      title: `Which events do you want to ${converting ? 'convert' : action}?`,
    },
    (index) => {
      const scope = choices[index];
      if (scope && !(blocked && scope === 'series')) {
        onChoose(scope);
      }
    },
  );
}

function impact(action: TodoKind, model: TaskModel) {
  const all = model.convertScope === 'series';
  const effect = all ? 'Replaces the entire series.' : 'Other events stay on your calendar.';
  if (action === 'task') {
    return `${effect} Tasks keep the date only, without a time or repeats.`;
  }
  if (all && model.unsupportedSeries) {
    return `${unsupported} Choose one event or keep the series on your calendar.`;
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
    label: { color: colors.text, fontSize: 17 },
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
    value: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: 6 },
  });
