import {
  removeAccountQuestion,
  useAccounts,
  useCalendars,
  useGuardedMutations,
  usePendingOpsRead,
  useSyncStatus,
  useTaskLists,
} from '@calendar/app-state';
import { historyStatusLabel } from '@calendar/core';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActionSheetIOS, Alert } from 'react-native';
import { askLoss } from '../lossAlert.ts';
import { useTheme } from '../theme.ts';
import {
  ActionRow,
  Avatar,
  Footer,
  LeadingSpace,
  LeadingSymbol,
  PageHero,
  Row,
  Section,
  SettingsPage,
  VisibilityRow,
} from '../GroupedList.tsx';
import { NewCalendarRow } from './NewCalendarRow.tsx';
import { useSettingsConnections } from './SettingsContext.tsx';
import { avatarColors } from './SettingsRoot.tsx';

/**
 * One Google account: whether it is signed in, how far its history got,
 * its calendars and task lists (tap to show or hide, ⓘ for a calendar's
 * name, color and removal), and removing it — confirmed, and refused while its unsynced
 * changes cannot be counted.
 */
export function AccountPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const accounts = useAccounts();
  const calendars = useCalendars();
  const taskLists = useTaskLists();
  const syncStatus = useSyncStatus();
  const guarded = useGuardedMutations();
  // Not `usePendingOps`: its empty fallback while loading would read as
  // "nothing unsynced".
  const pendingOps = usePendingOpsRead();
  const { addAccount, busy, error } = useSettingsConnections();
  const google = accounts.filter((account) => account.provider === 'google');
  const account = google.find((candidate) => candidate.id === id);

  if (!account) {
    return (
      <SettingsPage testID="settings-page-account">
        <Footer>This account is no longer on this iPhone.</Footer>
      </SettingsPage>
    );
  }

  const status = syncStatus.find((entry) => entry.accountId === account.id);
  // An account that cannot sync (re-auth pending) never finishes an
  // import, so "importing" would be a lie there; what it already holds
  // is still worth stating.
  const historyLine =
    status && !(status.importing && account.status !== 'ok') ? historyStatusLabel(status) : null;
  const tint = avatarColors(
    colors,
    google.findIndex((candidate) => candidate.id === account.id),
  );
  const ownCalendars = calendars.filter((calendar) => calendar.accountId === account.id);
  const ownLists = taskLists.filter((list) => list.accountId === account.id);

  const remove = () => {
    // Never rejects (askingMutation): a question, or done. The alert
    // outlives this page.
    const removeAsking = (confirmSourceLoss?: true) => {
      void guarded.removeAccount({ accountId: account.id, confirmSourceLoss }).then((asked) => {
        if (asked !== undefined) {
          askLoss(asked, 'Delete and Remove', () => removeAsking(true));
        }
      });
    };
    const removeNow = () => {
      removeAsking();
      router.back();
    };
    const question = removeAccountQuestion(account, pendingOps);
    if (!question) {
      removeNow();
      return;
    }
    // A shown sheet cannot update when the queue read lands, so it offers
    // Remove only with the count already in it.
    if (!question.canRemove) {
      Alert.alert(question.title, question.message, [{ style: 'cancel', text: 'OK' }]);
      return;
    }
    ActionSheetIOS.showActionSheetWithOptions(
      {
        cancelButtonIndex: 1,
        destructiveButtonIndex: 0,
        message: question.message,
        options: ['Remove Account', 'Cancel'],
        title: question.title,
      },
      (index) => {
        if (index === 0) {
          removeNow();
        }
      },
    );
  };

  return (
    <SettingsPage testID="settings-page-account">
      <PageHero
        icon={
          <Avatar
            background={tint.background}
            foreground={tint.foreground}
            label={(account.displayName ?? account.email).charAt(0).toUpperCase()}
            size={72}
            uri={account.avatarUrl}
          />
        }
        subtitle={account.displayName ? `${account.displayName} · Google` : 'Google Account'}
        title={account.email}
      />
      {error?.from === 'google' && error.email === account.email ? (
        <Footer tone="danger">{error.message}</Footer>
      ) : null}

      {account.status === 'reauth_required' ? (
        <Section footer="Google ended this session. What you change meanwhile stays on this iPhone and syncs after you sign in.">
          <Row
            leading={<LeadingSymbol color={colors.warning} name="exclamationmark.triangle.fill" />}
            title={account.displayName ? 'Session Expired' : 'Not Signed In'}
          />
          <ActionRow
            disabled={busy}
            leading={<LeadingSpace />}
            onPress={() => void addAccount({ loginHint: account.email })}
            testID={`reconnect-account-${account.id}`}
            title={account.displayName ? 'Sign In Again' : 'Sign In'}
          />
        </Section>
      ) : null}

      {historyLine ? (
        <Section>
          <Row
            title="Calendar History"
            value={historyLine}
            valueTestID={`sync-history-${account.id}`}
          />
        </Section>
      ) : null}

      {ownCalendars.length > 0 || account.status === 'ok' ? (
        <Section header="Calendars">
          {ownCalendars.map((calendar) => (
            <VisibilityRow
              color={calendar.colorHex}
              infoLabel={`${calendar.summary}: details`}
              infoTestID={`calendar-color-${calendar.id}`}
              key={calendar.id}
              onInfo={() =>
                router.push({
                  params: { accountId: calendar.accountId, calendarId: calendar.id },
                  pathname: '/settings/calendar',
                })
              }
              onToggle={() =>
                void guarded.setCalendarVisible({
                  accountId: calendar.accountId,
                  calendarId: calendar.id,
                  isVisible: !calendar.isVisible,
                })
              }
              testID={`calendar-visible-${calendar.id}`}
              title={calendar.summary}
              visible={calendar.isVisible}
            />
          ))}
          {account.status === 'ok' ? <NewCalendarRow account={account} /> : null}
        </Section>
      ) : null}

      {account.tasksEnabled ? (
        ownLists.length > 0 ? (
          <Section
            footer="Tap a calendar or list to show or hide it in Maytide. Tap ⓘ to rename, recolor or delete a calendar."
            header="Task Lists"
          >
            {ownLists.map((list) => (
              <VisibilityRow
                color={list.colorHex ?? colors.primary}
                key={list.id}
                onToggle={() =>
                  void guarded.setTaskListVisible({
                    accountId: list.accountId,
                    isVisible: !list.isVisible,
                    taskListId: list.id,
                  })
                }
                testID={`task-list-${list.id}`}
                title={list.title}
                visible={list.isVisible}
              />
            ))}
          </Section>
        ) : null
      ) : (
        // Tasks left out at sign-in: signing in again re-consents and
        // upgrades the account in place.
        <Section
          footer="This account has not allowed Google Tasks. Sign in once more to allow it."
          header="Task Lists"
        >
          <ActionRow
            disabled={busy}
            onPress={() => void addAccount({ loginHint: account.email, tasks: true })}
            testID={`allow-tasks-${account.id}`}
            title="Allow Google Tasks…"
          />
        </Section>
      )}

      {account.contactsEnabled || account.status !== 'ok' ? null : (
        // Contacts left out at sign-in: signing in again re-consents and
        // upgrades the account in place.
        <Section
          footer="This account has not allowed Google Contacts. Sign in once more for guest suggestions and birthdays from it."
          header="Contacts"
        >
          <ActionRow
            disabled={busy}
            onPress={() => void addAccount({ contacts: true, loginHint: account.email })}
            testID={`allow-contacts-${account.id}`}
            title="Allow Google Contacts…"
          />
        </Section>
      )}

      <Section>
        <ActionRow
          onPress={remove}
          testID={`remove-account-${account.id}`}
          title="Remove Account…"
          tone="destructive"
        />
      </Section>
    </SettingsPage>
  );
}
