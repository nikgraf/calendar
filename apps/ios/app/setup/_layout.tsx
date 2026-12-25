import { Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { setSetupPhase } from '../../src/settingsCodeInbox.ts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SettingsProvider } from '../../src/ui/settings/SettingsContext.tsx';
import { SetupProvider } from '../../src/ui/setup/SetupContext.tsx';
import { groupedGround, useTheme } from '../../src/ui/theme.ts';
import { NOTICE_GAP, NoticeStack } from '../../src/ui/Toast.tsx';

/** A step opened directly lands over the welcome, so Back always leads somewhere. */
export const unstable_settings = { anchor: 'index' };

/**
 * The first run: a full-screen modal over the tabs holding its own stack
 * of steps — the welcome, "What do you use?", one screen per ticked
 * source, and the copy door with its screen after. The pages draw their
 * own bar (the step dots, Skip), so the stack shows no header. The
 * connection state is the one Settings uses (`SettingsProvider`: the
 * permission statuses, Google sign-in, the device connects), mounted
 * here as well so the steps share it. So are the notices, over the home
 * indicator, since the modal hides the tabs' own.
 */
export default function SetupLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // The settings-code inbox: while the setup is up, a code that arrives
  // goes to its copy step; once it is gone, to Settings.
  useEffect(() => {
    setSetupPhase('open');
    return () => setSetupPhase('closed', router);
  }, [router]);
  return (
    <GestureHandlerRootView style={styles.root}>
      <SettingsProvider>
        <SetupProvider>
          <Stack
            screenOptions={{
              contentStyle: { backgroundColor: groupedGround(colors) },
              headerShown: false,
            }}
          >
            <Stack.Screen
              name="index"
              options={{ contentStyle: { backgroundColor: colors.canvas } }}
            />
            <Stack.Screen name="sources" />
            <Stack.Screen name="google" />
            <Stack.Screen name="apple-calendar" />
            <Stack.Screen name="reminders" />
            <Stack.Screen name="copy" />
            <Stack.Screen name="copied" />
          </Stack>
        </SetupProvider>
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
