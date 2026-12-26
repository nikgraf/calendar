import { Stack } from 'expo-router';
import { useTheme } from '../../../src/ui/theme.ts';

/** Ask opened straight from a lesson still has the search under it, for Back. */
export const unstable_settings = { anchor: 'index' };

/**
 * The Search tab is a native stack: the search, whose header holds the
 * system search field (`Stack.SearchBar`, which iOS 26 moves into the tab
 * bar for a tab with the search role), and Ask your calendar, pushed by
 * the search's Ask row.
 */
export default function SearchLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.canvas },
        headerLargeTitleShadowVisible: false,
        headerLargeTitleStyle: { color: colors.text },
        headerShadowVisible: false,
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.text },
        headerTransparent: true,
      }}
    >
      <Stack.Screen name="index" options={{ headerLargeTitleEnabled: true, title: 'Search' }} />
      <Stack.Screen name="ask" options={{ title: 'Ask' }} />
    </Stack>
  );
}
