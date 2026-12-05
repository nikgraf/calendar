import { type SearchFilterChip, searchChipId } from '@calendar/core';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { actionText, BOX_FONT_SCALE, type ThemeColors, useStyles } from './theme.ts';

/**
 * The search's tokens as a row of chips under the system search field
 * (which cannot hold them): a tap opens the Filters sheet, × takes one
 * away, "Filters" opens the sheet to add one, "Clear" empties words and
 * tokens. Scrolls sideways like the Tasks tab's list chips; a chip never
 * stretches.
 */
export function SearchFilterChips({
  chips,
  onClear,
  onOpenFilters,
  onRemove,
  showClear,
}: {
  chips: ReadonlyArray<SearchFilterChip>;
  onClear: () => void;
  onOpenFilters: () => void;
  onRemove: (chip: SearchFilterChip) => void;
  showClear: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <ScrollView
      contentContainerStyle={styles.row}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.scroller}
      testID="search-chips"
    >
      {chips.map((chip) => (
        <View key={searchChipId(chip)} style={styles.chip} testID="search-token">
          <Pressable
            accessibilityRole="button"
            hitSlop={4}
            onPress={onOpenFilters}
            testID={`search-chip-${chip.field}${chip.key === undefined ? '' : `-${chip.key}`}`}
          >
            <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.label}>
              {chip.label}
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel={`Remove ${chip.label}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onRemove(chip)}
            testID="search-chip-remove"
          >
            <Text style={styles.remove}>×</Text>
          </Pressable>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        onPress={onOpenFilters}
        style={styles.add}
        testID="search-filters"
      >
        <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.addLabel}>
          + Filters
        </Text>
      </Pressable>
      {showClear ? (
        <Pressable
          accessibilityRole="button"
          onPress={onClear}
          style={styles.add}
          testID="search-clear"
        >
          <Text maxFontSizeMultiplier={BOX_FONT_SCALE} style={styles.addLabel}>
            Clear
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    add: {
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    addLabel: {
      ...actionText(colors),
      fontSize: 14,
    },
    chip: {
      alignItems: 'center',
      backgroundColor: colors.fill,
      borderRadius: 8,
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    label: {
      color: colors.text,
      fontSize: 14,
    },
    remove: {
      color: colors['text-secondary'],
      fontSize: 16,
      lineHeight: 18,
    },
    row: {
      alignItems: 'center',
      gap: 6,
      paddingVertical: 4,
    },
    // A horizontal ScrollView in a column stretches unless told not to.
    scroller: {
      flexGrow: 0,
      flexShrink: 0,
    },
  });
