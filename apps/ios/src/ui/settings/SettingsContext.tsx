import { errorMessage, useBackendMutations } from '@calendar/app-state';
import { isSignInCancelled } from '@calendar/core';
import { Effect } from 'effect';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Linking } from 'react-native';
import { iosAppleCalendarClient } from '../../appleCalendarClient.ts';
import { iosContactsClient } from '../../contactsClient.ts';
import { iosRemindersClient } from '../../remindersClient.ts';

export const IOS_SETTINGS_PATH = 'Settings › Privacy & Security';
/**
 * Retry a stale permission status after the prompt closes. A CI runner
 * has shown several seconds of "notDetermined" after "Allow".
 */
const STATUS_SETTLE_TRIES = 40;
const STATUS_SETTLE_MS = 200;
/** The statuses a granted connect ends on; any other right after one is an old answer. */
const GRANTED = ['authorized', 'fullAccess', 'limited'];

export type Connection = 'calendar' | 'contacts' | 'google' | 'reminders';
export type DeviceConnection = Exclude<Connection, 'google'>;

/**
 * A failed action, and what it was for: a page shows only failures of
 * what it offers, Settings' first page all of them.
 */
interface ConnectionFailure {
  /** The Google account that was to sign in; none for a new one. */
  readonly email?: string | undefined;
  /** `settings`: iOS's own Settings did not open. */
  readonly from: Connection | 'settings';
  readonly message: string;
}

interface SettingsConnections {
  /**
   * Google sign-in; `loginHint` is the account being reconnected, so
   * Google opens on it, and `tasks: false` or `contacts: false` (the
   * setup's Tasks or Contacts box unticked) leaves those scopes off the
   * consent screen.
   */
  addAccount: (options?: {
    readonly contacts?: boolean | undefined;
    readonly loginHint?: string | undefined;
    readonly tasks?: boolean | undefined;
  }) => Promise<void>;
  /** A sign-in or device connection is in flight; every connect action waits. */
  busy: boolean;
  /** The Apple Calendar permission status (`checking…` until read). */
  calendar: string;
  /** Asks iOS, connects on a grant; resolves with whether it was granted (undefined: the ask itself failed). */
  connectDevice: (provider: DeviceConnection) => Promise<boolean | undefined>;
  connecting: Connection | null;
  contacts: string;
  /** The last Contacts connection did not finish, whatever iOS reports now. */
  contactsConnectionFailed: boolean;
  /** The last failure of an action started on any page, until the next one starts. */
  error: ConnectionFailure | null;
  openSettings: () => Promise<void>;
  reminders: string;
}

/**
 * What each mounted provider does when another one's connect ends: a
 * lesson opened from Settings stands over it with a provider of its own.
 */
const otherConnects = new Set<(provider: DeviceConnection, granted: boolean | undefined) => void>();

const SettingsConnectionsContext = createContext<SettingsConnections | null>(null);

/**
 * What the Settings pages share about connections: the three Apple
 * permission statuses (read on open and whenever the app comes back,
 * since the user may have just changed them in iOS Settings), Google
 * sign-in, the device connects, and the last error. Mounted once by the
 * Settings stack, so a pushed page and the page under it agree. The setup
 * and a lesson mount their own: `otherConnects` keeps Settings under a
 * lesson in step with what was connected there.
 */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const mutations = useBackendMutations();
  const [connecting, setConnecting] = useState<Connection | null>(null);
  const busyRef = useRef(false);
  const [error, setError] = useState<ConnectionFailure | null>(null);
  const [contacts, setContacts] = useState('checking…');
  const [contactsConnectionFailed, setContactsConnectionFailed] = useState(false);
  const [reminders, setReminders] = useState('checking…');
  const [calendar, setCalendar] = useState('checking…');
  const refreshVersion = useRef(0);

  const refreshPermissions = useCallback(async () => {
    const version = ++refreshVersion.current;
    const check = <Status, Failure>(status: Effect.Effect<Status, Failure>) =>
      status.pipe(Effect.orElseSucceed(() => 'Could not check access.'));
    const [contactsStatus, remindersStatus, calendarStatus] = await Effect.runPromise(
      Effect.all(
        [
          check(iosContactsClient.status),
          check(iosRemindersClient.status),
          check(iosAppleCalendarClient.status),
        ],
        { concurrency: 'unbounded' },
      ),
    );
    if (version === refreshVersion.current) {
      setContacts(contactsStatus);
      setReminders(remindersStatus);
      setCalendar(calendarStatus);
    }
    return { calendar: calendarStatus, contacts: contactsStatus, reminders: remindersStatus };
  }, []);

  const onOtherConnect = useCallback(
    (provider: DeviceConnection, granted: boolean | undefined) => {
      if (provider === 'contacts' && granted) {
        setContactsConnectionFailed(false);
      }
      void refreshPermissions();
    },
    [refreshPermissions],
  );

  useEffect(() => {
    void refreshPermissions();
    otherConnects.add(onOtherConnect);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshPermissions();
      }
    });
    return () => {
      refreshVersion.current += 1;
      otherConnects.delete(onOtherConnect);
      subscription.remove();
    };
  }, [onOtherConnect, refreshPermissions]);

  const connectDevice = useCallback(
    async (provider: DeviceConnection): Promise<boolean | undefined> => {
      if (busyRef.current) {
        return undefined;
      }
      busyRef.current = true;
      setConnecting(provider);
      setError(null);
      let granted: boolean | undefined;
      const name =
        provider === 'contacts'
          ? 'Contacts'
          : provider === 'calendar'
            ? 'Apple Calendar'
            : 'Apple Reminders';
      try {
        const connect =
          provider === 'contacts'
            ? mutations.connectContacts
            : provider === 'calendar'
              ? mutations.connectAppleCalendar
              : mutations.connectReminders;
        granted = (await connect(undefined)).granted;
        if (provider === 'contacts') {
          setContactsConnectionFailed(!granted);
        }
      } catch (error) {
        if (provider === 'contacts') {
          setContactsConnectionFailed(true);
        }
        setError({
          from: provider,
          message: `Could not connect ${name}: ${errorMessage(error)}`,
        });
      } finally {
        let statuses = await refreshPermissions();
        // iOS records the answer shortly after the prompt closes: a read right
        // after "Allow" or "Don't Allow" can still say notDetermined, which
        // left the connect row up after a grant and reported "the prompt did
        // not open" after a refusal. Give it a moment before trusting it.
        for (
          let attempt = 0;
          granted !== undefined &&
          (statuses[provider] === 'notDetermined' ||
            (granted && !GRANTED.includes(statuses[provider]))) &&
          attempt < STATUS_SETTLE_TRIES;
          attempt += 1
        ) {
          await new Promise((resolve) => setTimeout(resolve, STATUS_SETTLE_MS));
          statuses = await refreshPermissions();
        }
        if (granted === false) {
          const status = statuses[provider];
          if (status === 'notDetermined') {
            setError({
              from: provider,
              message: `The ${name} permission prompt did not open. Try again.`,
            });
          } else if (status === 'authorized' || status === 'limited' || status === 'fullAccess') {
            setError({
              from: provider,
              message: `${name} access is allowed, but the connection did not finish. Try again.`,
            });
          } else if (!['denied', 'restricted', 'unavailable', 'writeOnly'].includes(status)) {
            setError({ from: provider, message: `${name}: ${status} Try again.` });
          }
        }
        busyRef.current = false;
        setConnecting(null);
        for (const tell of otherConnects) {
          if (tell !== onOtherConnect) {
            tell(provider, granted);
          }
        }
      }
      return granted;
    },
    [mutations, onOtherConnect, refreshPermissions],
  );

  const openSettings = useCallback(async () => {
    setError(null);
    try {
      await Linking.openSettings();
    } catch (error) {
      setError({ from: 'settings', message: `Could not open Settings: ${errorMessage(error)}` });
    }
  }, []);

  const addAccount = useCallback(
    async (
      options: {
        readonly contacts?: boolean;
        readonly loginHint?: string;
        readonly tasks?: boolean;
      } = {},
    ) => {
      if (busyRef.current) {
        return;
      }
      busyRef.current = true;
      setConnecting('google');
      setError(null);
      try {
        await mutations.addAccount(options);
      } catch (error) {
        // A dismissed sheet is the user changing their mind, not an error.
        if (!isSignInCancelled(error)) {
          setError({ email: options.loginHint, from: 'google', message: errorMessage(error) });
        }
      } finally {
        busyRef.current = false;
        setConnecting(null);
      }
    },
    [mutations],
  );

  const value = useMemo(
    () => ({
      addAccount,
      busy: connecting !== null,
      calendar,
      connectDevice,
      connecting,
      contacts,
      contactsConnectionFailed,
      error,
      openSettings,
      reminders,
    }),
    [
      addAccount,
      calendar,
      connectDevice,
      connecting,
      contacts,
      contactsConnectionFailed,
      error,
      openSettings,
      reminders,
    ],
  );
  return (
    <SettingsConnectionsContext.Provider value={value}>
      {children}
    </SettingsConnectionsContext.Provider>
  );
}

/** The Settings stack's shared connection state; only inside `SettingsProvider`. */
export const useSettingsConnections = (): SettingsConnections => {
  const value = useContext(SettingsConnectionsContext);
  if (!value) {
    throw new Error('useSettingsConnections outside SettingsProvider');
  }
  return value;
};
