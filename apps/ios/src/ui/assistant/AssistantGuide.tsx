import {
  type GuideExample,
  type GuideNames,
  guideChips,
  guideIntro,
  guideSections,
  guideTips,
  type NameReading,
  nameReadingNote,
} from '@calendar/ai';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { type ThemeColors, useStyles, useTheme } from '../theme.ts';

/** A calendar's or a list's color, by its name. */
export type ColorOf = (kind: 'calendar' | 'list', name: string) => string | undefined;

/**
 * The empty conversation's examples (`guideChips`): a tap puts one in the
 * field, to send or change first.
 */
export function GuideChips({
  disabled,
  names,
  onPick,
}: {
  /** A phrase is on its way: its words would go over a pick (`canSay`). */
  readonly disabled: boolean;
  readonly names: GuideNames;
  readonly onPick: (words: string) => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.chips} testID="assistant-examples">
      {guideChips(names).map((example) => (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          key={example.words}
          onPress={() => onPick(example.words)}
          style={({ pressed }) => [styles.chip, (pressed || disabled) && styles.pressed]}
          testID="assistant-example"
        >
          <Text style={styles.chipText}>{example.words}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function NameRow({
  color,
  kind,
  last,
  reading,
}: {
  readonly color: string | undefined;
  readonly kind: 'calendar' | 'list';
  readonly last: boolean;
  readonly reading: NameReading;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const note = nameReadingNote(reading.kind);
  return (
    <View style={[styles.nameRow, !last && styles.separated]} testID="assistant-guide-name">
      {kind === 'list' ? (
        <SymbolView
          name="list.bullet"
          size={14}
          style={styles.nameMark}
          tintColor={color ?? colors['text-secondary']}
        />
      ) : (
        <View style={[styles.nameDot, { backgroundColor: color ?? colors['border-strong'] }]} />
      )}
      <View style={styles.nameText}>
        <Text style={styles.name}>{reading.name}</Text>
        {note === undefined ? null : <Text style={styles.nameNote}>{note}</Text>}
      </View>
    </View>
  );
}

function Example({
  disabled,
  example,
  last,
  onPick,
}: {
  readonly disabled: boolean;
  readonly example: GuideExample;
  readonly last: boolean;
  readonly onPick: ((words: string) => void) | undefined;
}) {
  const styles = useStyles(makeStyles);
  const body = (
    <>
      <Text style={styles.exampleWords}>
        {onPick === undefined ? `“${example.words}”` : example.words}
      </Text>
      {example.shows === undefined ? null : (
        <Text style={styles.exampleShows}>{example.shows}</Text>
      )}
    </>
  );
  return onPick === undefined ? (
    <View style={[styles.example, !last && styles.separated]}>{body}</View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onPick(example.words)}
      style={({ pressed }) => [
        styles.example,
        !last && styles.separated,
        (pressed || disabled) && styles.pressed,
      ]}
      testID="assistant-guide-example"
    >
      {body}
    </Pressable>
  );
}

/**
 * What can be said to the Assistant (`guideSections`), in the
 * conversation's place: the calendars and lists it is told of, examples
 * to try (a tap puts one in the field and goes back), what to say once it
 * answered, find a time, Ask, and what words do best. Grouped as a
 * settings page is, with Back at its top.
 */
export function AssistantGuide({
  colorOf,
  disabled,
  names,
  onBack,
  onPick,
}: {
  readonly colorOf: ColorOf;
  /** A phrase is on its way: its words would go over a pick (`canSay`). */
  readonly disabled: boolean;
  readonly names: GuideNames;
  readonly onBack: () => void;
  readonly onPick: (words: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const rows = [
    ...names.calendars.map((reading) => ({ kind: 'calendar' as const, reading })),
    ...names.lists.map((reading) => ({ kind: 'list' as const, reading })),
  ];
  const tips = guideTips('iPhone');
  return (
    <ScrollView
      contentContainerStyle={styles.guide}
      keyboardShouldPersistTaps="handled"
      style={styles.scroller}
      testID="assistant-guide"
    >
      <Pressable
        accessibilityLabel="Back to the Assistant"
        accessibilityRole="button"
        hitSlop={8}
        onPress={onBack}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        testID="assistant-guide-back"
      >
        <SymbolView name="chevron.left" size={15} tintColor={colors.text} />
        <Text style={styles.backLabel}>Back</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>
        What you can say
      </Text>
      <Text style={styles.intro}>{guideIntro('iPhone')}</Text>
      {rows.length > 0 ? (
        <View>
          <Text style={styles.sectionTitle}>YOUR CALENDARS AND LISTS</Text>
          <View style={styles.group}>
            {rows.map(({ kind, reading }, index) => (
              <NameRow
                color={colorOf(kind, reading.name)}
                key={`${kind}:${reading.name}`}
                kind={kind}
                last={index === rows.length - 1}
                reading={reading}
              />
            ))}
          </View>
          <Text style={styles.footnote}>Say one by its name to put an entry there.</Text>
        </View>
      ) : null}
      {guideSections('iPhone').map((section) => (
        <View key={section.title}>
          <Text style={styles.sectionTitle}>{section.title.toUpperCase()}</Text>
          <View style={styles.group}>
            {section.examples.map((example, index) => (
              <Example
                disabled={disabled}
                example={example}
                key={example.words}
                last={index === section.examples.length - 1}
                onPick={section.tryable ? onPick : undefined}
              />
            ))}
          </View>
          {section.note === undefined ? null : <Text style={styles.footnote}>{section.note}</Text>}
        </View>
      ))}
      <View>
        <Text style={styles.sectionTitle}>WORDS THAT WORK BEST</Text>
        <View style={styles.group}>
          {tips.map((tip, index) => (
            <Text key={tip.lead} style={[styles.tip, index < tips.length - 1 && styles.separated]}>
              <Text style={styles.tipLead}>{tip.lead}</Text> {tip.text}
            </Text>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    back: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      flexDirection: 'row',
      gap: 4,
      minHeight: 44,
    },
    backLabel: {
      color: colors.text,
      fontSize: 17,
    },
    chip: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      justifyContent: 'center',
      minHeight: 48,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    chips: {
      alignSelf: 'stretch',
      gap: 8,
      marginTop: 10,
    },
    chipText: {
      color: colors.text,
      fontSize: 16,
    },
    example: {
      gap: 2,
      minHeight: 44,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    exampleShows: {
      color: colors['text-secondary'],
      fontSize: 13,
    },
    exampleWords: {
      color: colors.text,
      fontSize: 17,
    },
    footnote: {
      color: colors['text-secondary'],
      fontSize: 13,
      lineHeight: 18,
      marginTop: 6,
      paddingHorizontal: 16,
    },
    group: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      overflow: 'hidden',
    },
    guide: {
      gap: 22,
      paddingBottom: 24,
      paddingHorizontal: 16,
      paddingTop: 4,
    },
    intro: {
      color: colors['text-secondary'],
      fontSize: 15,
      lineHeight: 20,
      marginTop: -14,
    },
    name: {
      color: colors.text,
      fontSize: 17,
    },
    nameDot: {
      borderRadius: 5,
      height: 10,
      marginTop: 6,
      width: 10,
    },
    nameMark: {
      height: 14,
      marginTop: 4,
      width: 14,
    },
    nameNote: {
      color: colors.warning,
      fontSize: 13,
      lineHeight: 18,
    },
    nameRow: {
      alignItems: 'flex-start',
      flexDirection: 'row',
      gap: 12,
      minHeight: 44,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    nameText: {
      flex: 1,
      gap: 2,
    },
    pressed: {
      opacity: 0.6,
    },
    scroller: {
      flex: 1,
    },
    sectionTitle: {
      color: colors['text-secondary'],
      fontSize: 13,
      marginBottom: 6,
      paddingHorizontal: 16,
    },
    separated: {
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    tip: {
      color: colors.text,
      fontSize: 15,
      lineHeight: 20,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    tipLead: {
      fontWeight: '600',
    },
    title: {
      color: colors.text,
      fontSize: 28,
      fontWeight: '700',
    },
  });
