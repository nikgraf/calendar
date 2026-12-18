import { SafeAreaView } from 'react-native';

/**
 * React Native's SafeAreaView, which it deprecates for
 * react-native-safe-area-context's. It pads by the view's own safe area:
 * none at the top of a page sheet, and the navigation bar's under a
 * see-through header (AskScreen measures that). The safe-area context's
 * view pads by its provider's instead, the window's inside a Modal, so
 * moving to it changes these layouts: its own change, checked on the
 * simulator.
 */
// eslint-disable-next-line typescript/no-deprecated -- kept until that change
export const OwnSafeAreaView = SafeAreaView;
