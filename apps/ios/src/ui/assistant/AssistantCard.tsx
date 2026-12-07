import {
  type CardLine,
  cardLines,
  type Draft,
  type DraftKeeps,
  type FieldChange,
} from '@calendar/app-state';
import { geoMatches, openInMapsUrl } from '@calendar/core';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { type ReactNode, use } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { BOX_FONT_SCALE, type ThemeColors, useStyles, useTheme } from '../theme.ts';
import { PlaceMap } from './PlaceMap.tsx';
import { SwitchAnchorContext } from './useViewSwitch.ts';

/** The card's map: a street around the place, short enough to keep the card a card. */
const MAP_HEIGHT = 132;

const ICONS: Partial<Record<CardLine['field'], SymbolViewProps['name']>> = {
  alert: 'bell',
  guests: 'person.2',
  location: 'mappin.and.ellipse',
  notes: 'text.alignleft',
  priority: 'exclamationmark.circle',
  reminders: 'bell',
  repeat: 'repeat',
  url: 'link',
};

/**
 * The lines a card shows of the notes, as the desktop's card: they may be
 * a whole mail (a capture keeps the text it read), and the form has them
 * in full.
 */
const NOTES_LINES = 2;

/**
 * A line's value: marked when the step changed it, with what it read
 * before struck through after it. Guests are listed one by one, so only
 * the ones the step invited are marked.
 */
function Value({ line }: { readonly line: CardLine }) {
  const styles = useStyles(makeStyles);
  // The id is on the text itself: a flow reads what the line says by it.
  const testID = `assistant-card-${line.field}`;
  if (line.names && line.added) {
    const { added, names } = line;
    return (
      <Text style={styles.value} testID={testID}>
        {names.map((name, index) => (
          <Text key={name}>
            {index > 0 ? ', ' : ''}
            <Text style={added.includes(name) ? styles.mark : null}>
              {added.includes(name) ? ` ${name} ` : name}
            </Text>
          </Text>
        ))}
      </Text>
    );
  }
  return (
    <Text
      numberOfLines={line.field === 'notes' ? NOTES_LINES : undefined}
      style={styles.value}
      testID={testID}
    >
      <Text style={line.changed ? styles.mark : null}>
        {line.changed ? ` ${line.text} ` : line.text}
      </Text>
      {line.was === undefined ? null : (
        <>
          {'  '}
          <Text style={styles.was}>{line.was}</Text>
        </>
      )}
    </Text>
  );
}

/**
 * An item as the assistant answers with it: where it goes, its title, the
 * day and the hours, then whatever else it holds (`cardLines`) — each
 * field the step changed marked in the `highlight` tint the form marks
 * its rows with, the old value struck through beside it. With `map`,
 * the place it holds on a map under them, a tap away from Maps — kept
 * out while the Assistant asks which place, whose own map shows them
 * all. `label` names the version; `footer` holds what can be done about
 * it. The desktop's card, with the same test ids.
 */
export function AssistantCard({
  changes,
  color,
  container,
  draft,
  footer,
  keeps,
  label,
  map = false,
}: {
  /** What the step the card is of did to the draft; empty marks nothing. */
  readonly changes: ReadonlyArray<FieldChange>;
  /** The calendar's or list's color, when it has one. */
  readonly color?: string | undefined;
  /** The calendar or list the item goes to, by name. */
  readonly container?: string | undefined;
  readonly draft: Draft;
  readonly footer?: ReactNode;
  /** What is saved where the draft goes (`DraftKeeps`): the card shows no time or guests that are not. */
  readonly keeps?: DraftKeeps | undefined;
  readonly label: string;
  /** Show the place the draft holds on a map (none while its place is asked about). */
  readonly map?: boolean | undefined;
}) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  // The title the form rises out of (`useViewSwitch`).
  const anchors = use(SwitchAnchorContext);
  const lines = cardLines(draft, changes, keeps);
  const when = lines.filter((line) => line.field === 'date' || line.field === 'time');
  const rest = lines.filter((line) => line.field !== 'date' && line.field !== 'time');
  const retitled = changes.some((change) => change.field === 'title');
  const title = draft.item.prefill.title || 'Untitled';
  const geo = draft.item.kind === 'event' ? draft.extras?.geo : undefined;
  const place =
    map && draft.item.kind === 'event' && geoMatches(geo, draft.item.prefill.location)
      ? geo
      : undefined;
  return (
    <View style={styles.card} testID="assistant-card">
      <View style={styles.top}>
        <View style={styles.container}>
          {color ? <View style={[styles.dot, { backgroundColor: color }]} /> : null}
          <Text
            maxFontSizeMultiplier={BOX_FONT_SCALE}
            numberOfLines={1}
            style={styles.secondary}
            testID="assistant-card-container"
          >
            {container ?? (draft.item.kind === 'task' ? 'To-do' : 'Event')}
          </Text>
        </View>
        <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.label}>
          {label.toUpperCase()}
        </Text>
      </View>
      <Text ref={anchors?.card} style={styles.title} testID="assistant-card-title">
        <Text style={retitled ? styles.mark : null}>{retitled ? ` ${title} ` : title}</Text>
      </Text>
      <View style={styles.line}>
        <SymbolView
          name="clock"
          size={17}
          style={styles.icon}
          tintColor={colors['text-secondary']}
          weight="medium"
        />
        <View style={styles.when}>
          {when.map((line) => (
            <Value key={line.field} line={line} />
          ))}
        </View>
      </View>
      {rest.map((line) => (
        <View key={line.field} style={styles.line}>
          <SymbolView
            name={ICONS[line.field] ?? 'pencil'}
            size={17}
            style={styles.icon}
            tintColor={colors['text-secondary']}
            weight="medium"
          />
          <View style={styles.rest}>
            <Value line={line} />
          </View>
        </View>
      ))}
      {place ? (
        <PlaceMap
          height={MAP_HEIGHT}
          label={place.name ?? place.source}
          names={[place.name ?? place.source]}
          numbered={false}
          onOpen={() => void Linking.openURL(openInMapsUrl(place))}
          places={[place]}
          testID="assistant-card-map"
        />
      ) : null}
      {footer}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      gap: 10,
      paddingBottom: 6,
      paddingHorizontal: 16,
      paddingTop: 14,
      shadowColor: '#000000',
      shadowOffset: { height: 2, width: 0 },
      shadowOpacity: 0.06,
      shadowRadius: 8,
    },
    container: {
      alignItems: 'center',
      flexDirection: 'row',
      flexShrink: 1,
      gap: 6,
    },
    dot: {
      borderRadius: 5,
      height: 10,
      width: 10,
    },
    icon: {
      height: 20,
      marginTop: 1,
      width: 20,
    },
    label: {
      color: colors['text-secondary'],
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.3,
    },
    line: {
      alignItems: 'flex-start',
      flexDirection: 'row',
      gap: 10,
    },
    /** What a step changed: the form's `highlight`, the words in the ink. */
    mark: {
      backgroundColor: colors.highlight,
      color: colors.text,
      fontWeight: '600',
    },
    rest: {
      flex: 1,
    },
    secondary: {
      color: colors['text-secondary'],
      flexShrink: 1,
      fontSize: 13,
    },
    title: {
      color: colors.text,
      fontSize: 20,
      fontWeight: '600',
      lineHeight: 25,
    },
    top: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'space-between',
    },
    value: {
      color: colors.text,
      fontSize: 16,
      lineHeight: 22,
    },
    was: {
      color: colors['text-secondary'],
      textDecorationLine: 'line-through',
    },
    when: {
      columnGap: 10,
      flex: 1,
      flexDirection: 'row',
      flexWrap: 'wrap',
      rowGap: 2,
    },
  });
