import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NotificationSettingsProvider } from '../../src/ui/settings/NotificationSettings.tsx';
import { SettingsProvider } from '../../src/ui/settings/SettingsContext.tsx';
import { groupedGround, useTheme } from '../../src/ui/theme.ts';
import { NOTICE_GAP, NoticeStack } from '../../src/ui/Toast.tsx';

/**
 * A page opened directly (a deep link into Settings) lands on top of the
 * root page. The calendar's unsynced badge opens the root itself, where
 * Unsynced Changes is the first row while there are any.
 */
export const unstable_settings = { anchor: 'index' };

/**
 * Settings: a modal over the tabs holding its own native stack — the root
 * list, then a page per pane (the Mac's panes, minus Agents) and the pages
 * under them. Done sits on the root only; a pushed page goes back, and the
 * sheet's swipe down closes Settings from anywhere. The providers hold the
 * connection state and the notification editors every page shares; the
 * notices cover every page, since the modal hides the tabs' own, and stand
 * over the home indicator.
 */
export default function SettingsLayout() {
  const { colors } = useTheme();
  const ground = groupedGround(colors);
  const insets = useSafeAreaInsets();
  return (
    <GestureHandlerRootView style={styles.root}>
      <SettingsProvider>
        <NotificationSettingsProvider>
          {/* A transparent header over the page's ground, iOS 26's own bar
              (a glass edge once content scrolls under it). A background
              color instead left an opaque band of the system background
              above every pushed page. The root has a small title too: Back
              to a large-titled root tall enough to scroll froze iOS 26 —
              the bar flipped between the large and the small title on every
              layout pass, and react-native-screens asks for another pass
              after each one. */}
          <Stack
            screenOptions={{
              contentStyle: { backgroundColor: ground },
              headerBackButtonDisplayMode: 'minimal',
              headerShadowVisible: false,
              headerTintColor: colors.primary,
              headerTitleStyle: { color: colors.text },
              headerTransparent: true,
            }}
          >
            <Stack.Screen name="index" options={{ title: 'Settings' }} />
            <Stack.Screen name="unsynced" options={{ title: 'Unsynced Changes' }} />
            <Stack.Screen name="account" options={{ title: '' }} />
            <Stack.Screen name="calendar" options={{ title: '' }} />
            <Stack.Screen name="calendar-view" options={{ title: 'Calendar' }} />
            <Stack.Screen name="default-calendar" options={{ title: 'Default Calendar' }} />
            <Stack.Screen name="device" options={{ title: 'On This iPhone' }} />
            <Stack.Screen name="time-zones" options={{ title: 'Time Zones' }} />
            <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
            <Stack.Screen name="birthdays" options={{ title: 'Birthdays' }} />
            <Stack.Screen name="birthday-person" options={{ title: '' }} />
            <Stack.Screen name="dictation" options={{ title: 'Dictation' }} />
            <Stack.Screen name="dictation-language" options={{ title: 'Language' }} />
            <Stack.Screen name="dictation-second-language" options={{ title: 'Second Language' }} />
            <Stack.Screen name="speech-model" options={{ title: 'Model' }} />
            <Stack.Screen name="getting-started" options={{ title: 'Getting Started' }} />
            <Stack.Screen name="mirrors" options={{ title: '' }} />
            <Stack.Screen name="mirror" options={{ title: '' }} />
            <Stack.Screen name="file" options={{ title: 'Settings File' }} />
            <Stack.Screen name="code" options={{ title: 'Code for Your Mac' }} />
            <Stack.Screen name="read-code" options={{ title: 'Read a Code' }} />
            <Stack.Screen name="advanced" options={{ title: 'Advanced' }} />
            <Stack.Screen name="acknowledgements" options={{ title: 'Acknowledgements' }} />
            <Stack.Screen name="assistant" options={{ title: 'Assistant' }} />
            <Stack.Screen name="diagnostics" options={{ title: 'Diagnostics' }} />
            <Stack.Screen name="pr-preview" options={{ title: 'PR Preview' }} />
            <Stack.Protected guard={__DEV__}>
              <Stack.Screen name="model-spike" options={{ title: 'Model Spike' }} />
              <Stack.Screen name="speech-spike" options={{ title: 'Speech Spike' }} />
            </Stack.Protected>
          </Stack>
        </NotificationSettingsProvider>
        <NoticeStack offset={insets.bottom + NOTICE_GAP} />
      </SettingsProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
