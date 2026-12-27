import { calendarChangeFailure } from '@calendar/app-state';
import { Alert } from 'react-native';

/** Asks for a calendar's name; an empty one, or the one it has, changes nothing. */
export const askCalendarName = ({
  confirmLabel,
  current = '',
  message,
  onName,
  title,
}: {
  readonly confirmLabel: string;
  readonly current?: string;
  readonly message?: string;
  readonly onName: (name: string) => void;
  readonly title: string;
}): void => {
  Alert.prompt(
    title,
    message,
    [
      { style: 'cancel', text: 'Cancel' },
      {
        onPress: (value) => {
          const name = (value ?? '').trim();
          if (name !== '' && name !== current) {
            onName(name);
          }
        },
        text: confirmLabel,
      },
    ],
    'plain-text',
    current,
  );
};

/**
 * Says why a calendar was not made, renamed or removed: an alert, since
 * the page that asked may be gone by the answer. An account that has not
 * allowed it is offered the sign-in that does.
 */
export const showCalendarFailure = (title: string, error: unknown, onSignIn: () => void): void => {
  const { message, signIn } = calendarChangeFailure(error);
  Alert.alert(
    title,
    message,
    signIn
      ? [
          { style: 'cancel', text: 'Not Now' },
          { onPress: onSignIn, text: 'Sign In Again' },
        ]
      : [{ style: 'cancel', text: 'OK' }],
  );
};
