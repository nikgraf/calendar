import {
  useBirthdayPeople,
  useBirthdayReminderOverrides,
  useLessonTried,
} from '@calendar/app-state';
import {
  birthdayMonthDay,
  birthdayPeopleRows,
  type BirthdayPersonRow,
  type BirthdayRecord,
  birthdayRemindersSummary,
  LISTED_CONTACTS_COPY,
} from '@calendar/core';
import { type Href, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BirthdayReminderRows } from '../BirthdayReminderRows.tsx';
import {
  Chevron,
  FieldRow,
  Footer,
  Row,
  Section,
  SettingsPage,
  SwitchRow,
  Tag,
} from '../GroupedList.tsx';
import { SegmentedControl } from '../SegmentedControl.tsx';
import { notificationsBlocked, useNotificationSettings } from './NotificationSettings.tsx';
import { NotificationsOff } from './NotificationsPage.tsx';

/** A person with a birthday, as their page needs them named. */
type PersonRef = Pick<BirthdayRecord, 'day' | 'displayName' | 'month' | 'year'>;

/** The page of one person with a birthday. */
export const birthdayPersonHref = (person: PersonRef): Href => ({
  params: {
    day: String(person.day),
    month: String(person.month),
    name: person.displayName,
    ...(person.year === undefined ? {} : { year: String(person.year) }),
  },
  pathname: '/settings/birthday-person',
});

/** How many of everyone are drawn before the page asks for a search. */
const EVERYONE_SHOWN = 100;

type PeopleTab = 'everyone' | 'exceptions';

const stateTag = (row: Extract<BirthdayPersonRow, { kind: 'birthday' }>): string | null =>
  row.state === 'custom' ? 'Custom' : row.state === 'off' ? 'Off' : null;

/**
 * Settings › Notifications › Birthdays: the switch, the reminders every
 * birthday gets, and the people. "Exceptions" lists those with reminders
 * of their own; "Everyone" is the people Maytide knows from the address
 * books (those with a birthday or an email address: it keeps no others),
 * with a search, where a person gets theirs — and a contact with no
 * birthday says where one can be added. The birthday editor is the one the Notifications page holds
 * (`useNotificationSettings`), so a save here asks iOS for permission the
 * same way and the two pages never overwrite each other. The switch is
 * on this page, so iOS's refusal is said here too.
 */
export function BirthdaysPage() {
  const router = useRouter();
  const notifications = useNotificationSettings();
  const overrides = useBirthdayReminderOverrides() ?? [];
  const people = useBirthdayPeople();
  const [tab, setTab] = useState<PeopleTab>('exceptions');
  const [query, setQuery] = useState('');
  const tried = useLessonTried();
  const { failure, settings } = notifications.birthdays;
  const save = (change: Parameters<typeof notifications.birthdays.save>[0]) => {
    notifications.birthdays.save(change);
    tried();
  };
  const rows = people ? birthdayPeopleRows(people, overrides, query) : [];
  const shown = rows.slice(0, EVERYONE_SHOWN);

  if (!settings) {
    return <SettingsPage testID="settings-page-birthdays">{null}</SettingsPage>;
  }
  return (
    <SettingsPage testID="settings-page-birthdays">
      {notificationsBlocked(notifications.birthdays, notifications.permission) ? (
        <NotificationsOff footer="Allow Maytide under Settings › Notifications, or no birthday reminder can reach you." />
      ) : null}
      <Section
        footer={
          failure ? (
            <Footer testID="birthday-notifications-failed" tone="danger">
              {failure}
            </Footer>
          ) : undefined
        }
      >
        <SwitchRow
          onValueChange={(enabled) => save({ enabled })}
          switchTestID="birthday-reminders-enabled"
          title="Birthday Reminders"
          value={settings.enabled}
        />
      </Section>

      <Section
        footer="For every birthday in your contacts, unless a person has reminders of their own. Tap a reminder to change or delete it."
        header="Default Reminders"
        testID="birthday-reminders"
      >
        <BirthdayReminderRows
          onChange={(reminders) => save({ reminders })}
          reminders={settings.reminders}
          testIDPrefix="birthday-reminder"
        />
      </Section>

      <Section header="People" />
      <View style={styles.tabs}>
        <SegmentedControl
          accessibilityLabel="People"
          ground
          grow
          onChange={setTab}
          options={[
            { label: 'Exceptions', testID: 'birthday-people-exceptions', value: 'exceptions' },
            { label: 'Everyone', testID: 'birthday-people-everyone', value: 'everyone' },
          ]}
          value={tab}
        />
      </View>

      {tab === 'exceptions' ? (
        <Section
          footer={
            overrides.length === 0
              ? 'Nobody has reminders of their own yet. Pick a person under Everyone to give them theirs.'
              : 'These people get their own reminders instead of the default ones.'
          }
          testID="birthday-overrides"
          tight
        >
          {overrides.map((override, index) => (
            <Row
              accessory={<Chevron />}
              key={`${override.displayName}:${String(override.month)}-${String(override.day)}`}
              onPress={() => router.push(birthdayPersonHref(override))}
              // Below the name, where it can wrap: a list with times is
              // longer than a row's value column.
              subtitle={birthdayRemindersSummary(override.reminders)}
              testID={`birthday-override-row-${String(index)}`}
              title={override.displayName}
            />
          ))}
        </Section>
      ) : (
        <>
          <Section tight>
            <FieldRow
              accessibilityLabel="Search contacts"
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              onChangeText={setQuery}
              placeholder="Search Contacts"
              returnKeyType="search"
              testID="birthday-people-search"
              value={query}
            />
          </Section>
          <Section
            footer={
              people === null
                ? undefined
                : rows.length === 0
                  ? query.trim() === ''
                    ? `Maytide sees no contacts yet. ${LISTED_CONTACTS_COPY} Connect Google Contacts or allow Contacts on this iPhone under Settings.`
                    : `No contact matches. ${LISTED_CONTACTS_COPY}`
                  : rows.length > shown.length
                    ? `The first ${String(shown.length)} of ${String(rows.length)}. Search to find the rest.`
                    : undefined
            }
            testID="birthday-people"
            tight
          >
            {shown.map((row, index) =>
              row.kind === 'birthday' ? (
                <Row
                  accessory={
                    <>
                      {stateTag(row) === null ? null : <Tag label={stateTag(row) ?? ''} />}
                      <Chevron />
                    </>
                  }
                  key={`b:${row.record.id}`}
                  onPress={() => router.push(birthdayPersonHref(row.record))}
                  subtitle={birthdayMonthDay(row.record)}
                  testID={`birthday-person-${String(index)}`}
                  title={row.record.displayName}
                />
              ) : (
                <Row
                  accessory={<Chevron />}
                  key={`w:${row.contact.id}`}
                  onPress={() =>
                    router.push({
                      params: { id: row.contact.id },
                      pathname: '/settings/birthday-person',
                    })
                  }
                  subtitle="No birthday yet"
                  testID={`birthday-person-${String(index)}`}
                  title={row.contact.displayName}
                />
              ),
            )}
          </Section>
        </>
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  tabs: {
    marginHorizontal: 16,
  },
});
