import { Pressable, Text } from 'react-native';
import { useSheetStyles } from './editSheetShared.ts';
import { BOX_FONT_SCALE } from './theme.ts';

/**
 * What a capsule is filled with: ink for the sheet's main action, else a
 * tone apart from the ground it sits on (a grey on the plain white sheet,
 * white on the grouped one), so its edge shows without a border.
 */
type Look =
  | { readonly ground?: never; readonly primary: true }
  | { readonly ground: 'grouped' | 'plain'; readonly primary?: false };

/** The same 44 pt capsule for every sheet's Close, Cancel, Edit, Done and Save. */
export function SheetButton({
  busy = false,
  disabled = false,
  label,
  onPress,
  testID,
  ...look
}: Look & {
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const styles = useSheetStyles();
  const primary = look.primary === true;
  const fill =
    look.primary === true
      ? styles.capsulePrimary
      : look.ground === 'plain'
        ? styles.capsuleOnPlain
        : styles.capsuleOnGrouped;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.capsule, fill, (busy || disabled) && styles.busy]}
      testID={testID}
    >
      <Text
        maxFontSizeMultiplier={BOX_FONT_SCALE}
        style={[styles.capsuleLabel, primary && styles.capsulePrimaryLabel]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
