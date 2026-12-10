import type { MicLevel } from '@calendar/app-state';
import { HALO_NO_SOUND, haloLook, haloStep } from '@calendar/core';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { type ThemeColors, useStyles } from '../theme.ts';

/**
 * The halo behind the microphone's disc while it listens: two rings that
 * swell with what the microphone picks up, so speaking shows it is heard,
 * and stay a thin rim in a quiet room. Their motion and looks are core's
 * (`haloStep`, `haloLook`), run on the UI thread a frame at a time: the
 * meter reaches them from JS about ten times a second, and no render
 * follows it. With no sound arriving the near ring stands still, dashed.
 * Fills what it is put in (the disc's box) and takes no touch.
 */
export function MicHalo({
  level,
  noSound,
}: {
  readonly level: MicLevel;
  /** The microphone is open and picks nothing up. */
  readonly noSound: boolean;
}) {
  const styles = useStyles(makeStyles);
  const still = useReducedMotion();
  const meter = useSharedValue(0);
  const near = useSharedValue(0);
  const far = useSharedValue(0);
  useEffect(
    () =>
      level.subscribe((value) => {
        meter.set(value);
      }),
    [level, meter],
  );
  useFrameCallback((frame) => {
    const rings = haloStep(
      { far: far.get(), near: near.get() },
      meter.get(),
      frame.timeSincePreviousFrame ?? 0,
    );
    near.set(rings.near);
    far.set(rings.far);
  });
  const nearStyle = useAnimatedStyle(() => {
    const look = noSound ? HALO_NO_SOUND : haloLook('near', 'thumb', near.get(), still);
    return { opacity: look.opacity, transform: [{ scale: look.scale }] };
  });
  const farStyle = useAnimatedStyle(() => {
    const look = haloLook('far', 'thumb', far.get(), still);
    return { opacity: look.opacity, transform: [{ scale: look.scale }] };
  });
  return (
    <>
      {noSound ? null : <Animated.View pointerEvents="none" style={[styles.ring, farStyle]} />}
      <Animated.View
        pointerEvents="none"
        style={[styles.ring, noSound && styles.noSound, nearStyle]}
        testID={noSound ? 'quick-add-mic-no-sound' : 'quick-add-mic-halo'}
      />
    </>
  );
}

/**
 * The disc pressed in a little while it is held: holding it is what
 * keeps it listening. Settles in a moment either way.
 */
export const useHeldStyle = (holding: boolean) => {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.set(withTiming(holding ? 0.96 : 1, { duration: 120 }));
  }, [holding, scale]);
  return useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
};

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    noSound: {
      backgroundColor: 'transparent',
      borderColor: colors.danger,
      borderStyle: 'dashed',
      borderWidth: 2,
    },
    ring: {
      backgroundColor: colors.danger,
      // Far past any disc's half: a circle at every size.
      borderRadius: 999,
      bottom: 0,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    },
  });
