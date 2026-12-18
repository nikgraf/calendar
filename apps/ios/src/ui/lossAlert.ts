import { Alert } from 'react-native';

/**
 * The yes/no before items go for good, as a native alert: the backend's
 * question (a copy whose Apple calendar or list was deleted cannot be put
 * back) with Cancel, and the destructive choice that goes ahead.
 */
export const askLoss = (question: string, confirmLabel: string, onConfirm: () => void): void => {
  Alert.alert('Delete for Good?', question, [
    { style: 'cancel', text: 'Cancel' },
    { onPress: onConfirm, style: 'destructive', text: confirmLabel },
  ]);
};
