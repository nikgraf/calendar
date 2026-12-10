import { useLocationField } from '@calendar/app-state';
import type { PlaceSuggestion } from '@calendar/core';
import { useState } from 'react';
import { Keyboard, Modal, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { OwnSafeAreaView } from './OwnSafeAreaView.ts';
import { Row, Section } from './GroupedList.tsx';
import { type LocationUndo, seenLocation, typedOver, undoTyping } from './locationUndo.ts';
import { SheetButton } from './SheetButton.tsx';
import { BOX_FONT_SCALE, groupedGround, type ThemeColors, useStyles, useTheme } from './theme.ts';

/**
 * The editor's location, chosen on a screen of its own as iOS does it: a
 * search field pinned at the top, MapKit's places filling the space down
 * to the keyboard — typed into the form, they opened under it. The field
 * edits the editor's location as it is typed, as the form's field did:
 * each keystroke is a hand edit (hands-free dictation stops listening at
 * the first), and a turn that lands before one shows here too. A tapped
 * place is the pick (its coordinates resolved for the map); Done, or the
 * keyboard's Done, keeps the text as typed, since free text is always a
 * valid location, and with the field cleared the location is gone.
 * Cancel and a swipe down undo the typing: the text from before it
 * comes back (its pin counts again with it: `geoMatches`), and a turn
 * that landed in between stays (`locationUndo.ts`). The field already
 * suggests places for the text it opens on.
 */
export function LocationSheet({
  location,
  onClose,
  onPick,
  setLocation,
}: {
  location: string;
  onClose: () => void;
  onPick: (suggestion: PlaceSuggestion) => void;
  setLocation: (location: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  // What the screen's typing changed, for Cancel (`locationUndo.ts`).
  const [undo, setUndo] = useState<LocationUndo | undefined>(undefined);
  // Each location a render shows is seen once, as it arrives.
  const [shown, setShown] = useState(location);
  if (shown !== location) {
    setShown(location);
    setUndo(seenLocation(undo, location));
  }
  const field = useLocationField({
    location,
    onPick: (suggestion) => {
      Keyboard.dismiss();
      onPick(suggestion);
    },
    searchesAtOnce: true,
    setLocation: (text) => {
      setUndo((kept) => typedOver(kept, location, text));
      setLocation(text);
    },
  });
  // Every way out lets go of the keyboard first: a sheet unmounted while
  // its field holds it can leave the keyboard up over the editor.
  const done = () => {
    Keyboard.dismiss();
    onClose();
  };
  const cancel = () => {
    Keyboard.dismiss();
    const back = undoTyping(undo, location);
    if (back !== undefined) {
      setLocation(back);
    }
    onClose();
  };

  return (
    <Modal animationType="slide" onRequestClose={cancel} presentationStyle="pageSheet" visible>
      <OwnSafeAreaView style={styles.sheet}>
        <View style={styles.header}>
          <SheetButton ground="grouped" label="Cancel" onPress={cancel} testID="location-cancel" />
          <Text
            accessibilityRole="header"
            maxFontSizeMultiplier={BOX_FONT_SCALE}
            numberOfLines={1}
            style={styles.title}
          >
            Location
          </Text>
          <SheetButton label="Done" onPress={done} primary testID="location-done" />
        </View>
        <TextInput
          accessibilityLabel="Location"
          autoCorrect={false}
          autoFocus
          // The system ⓧ: one tap empties the field, and with it the
          // location.
          clearButtonMode="while-editing"
          onChangeText={field.setText}
          onSubmitEditing={done}
          placeholder="Enter Location"
          placeholderTextColor={colors['text-secondary']}
          returnKeyType="done"
          style={styles.search}
          testID="location-input"
          value={location}
        />
        <ScrollView
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.list}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          {field.open ? (
            <Section tight>
              {field.suggestions.map((place) => (
                <Row
                  disabled={field.stale}
                  key={`${place.title}\u001f${place.subtitle ?? ''}`}
                  onPress={() => field.choose(place)}
                  subtitle={place.subtitle}
                  testID="location-suggestion"
                  title={place.title}
                />
              ))}
            </Section>
          ) : null}
        </ScrollView>
      </OwnSafeAreaView>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    list: {
      paddingBottom: 48,
    },
    search: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      color: colors.text,
      fontSize: 17,
      marginHorizontal: 16,
      marginTop: 4,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    sheet: {
      backgroundColor: groupedGround(colors),
      flex: 1,
    },
    title: {
      color: colors.text,
      flex: 1,
      fontSize: 17,
      fontWeight: '600',
      textAlign: 'center',
    },
  });
