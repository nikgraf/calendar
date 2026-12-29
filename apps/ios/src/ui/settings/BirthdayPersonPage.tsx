import { errorMessage, useBirthdayOverrideEditor, useBirthdayPeople } from '@calendar/app-state';
import {
  birthdayMonthDay,
  type BirthdaylessContact,
  type BirthdayRecord,
  whereToAddBirthday,
} from '@calendar/core';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';
import { BirthdayReminderRows } from '../BirthdayReminderRows.tsx';
import { ActionRow, Footer, Row, Section, SettingsPage } from '../GroupedList.tsx';

type PersonRef = Pick<BirthdayRecord, 'day' | 'displayName' | 'month' | 'year'>;

/** The route's strings as a person, or null when they name none (a month 13, no name). */
const personOf = (params: {
  readonly day?: string;
  readonly month?: string;
  readonly name?: string;
  readonly year?: string;
}): PersonRef | null => {
  const day = Number(params.day);
  const month = Number(params.month);
  const year = params.year === undefined ? undefined : Number(params.year);
  if (
    !params.name ||
    !Number.isInteger(day) ||
    !Number.isInteger(month) ||
    day < 1 ||
    day > 31 ||
    month < 1 ||
    month > 12 ||
    (year !== undefined && !Number.isInteger(year))
  ) {
    return null;
  }
  return { day, displayName: params.name, month, ...(year === undefined ? {} : { year }) };
};

/**
 * One person's reminders: the default ones until one is added, changed
 * or deleted, then their own (saved at once). "Use Default Reminders"
 * hands them back and takes the person off the exceptions.
 */
function PersonReminders({ person }: { person: PersonRef }) {
  const editor = useBirthdayOverrideEditor(person);
  const [failure, setFailure] = useState<string | null>(null);
  if (!editor.loaded) {
    return null;
  }
  const run = (save: Promise<void>) =>
    void save.then(
      () => setFailure(null),
      (error: unknown) => setFailure(errorMessage(error)),
    );
  return (
    <>
      <Section
        footer={
          <>
            <Footer>
              {editor.overridden
                ? `Only for ${person.displayName}. Everyone else keeps the default reminders.`
                : `The default reminders. A change here makes them ${person.displayName}’s own.`}
            </Footer>
            {editor.enabled ? null : (
              <Footer testID="birthday-reminders-off">
                Birthday reminders are off. Turn them on to hear about this one.
              </Footer>
            )}
            {failure ? (
              <Footer testID="birthday-person-failed" tone="danger">
                {failure}
              </Footer>
            ) : null}
          </>
        }
        header="Reminders"
        testID="birthday-person-reminders"
      >
        <BirthdayReminderRows
          onChange={(reminders) => run(editor.save(reminders))}
          reminders={editor.reminders}
          testIDPrefix="birthday-person-reminder"
        />
      </Section>
      {editor.overridden ? (
        <Section>
          <ActionRow
            onPress={() => run(editor.reset())}
            testID="birthday-person-reset"
            title="Use Default Reminders"
          />
        </Section>
      ) : null}
    </>
  );
}

/** A contact with no birthday: which address books hold it, and where the date can be added. */
function WithoutBirthday({ contact }: { contact: BirthdaylessContact }) {
  return (
    <>
      <Section
        footer={`Maytide reads your contacts but does not change them. Add the birthday in ${whereToAddBirthday(contact)}, and ${contact.displayName} gets reminders like everyone else.`}
        testID="birthday-without"
      >
        <Row subtitle="No birthday yet" title={contact.displayName} />
        {contact.sources.map((source) => (
          <Row
            key={`${source.source}:${source.accountEmail ?? ''}:${source.url ?? ''}`}
            {...(source.source === 'google' && source.accountEmail
              ? { subtitle: source.accountEmail }
              : {})}
            title={source.source === 'google' ? 'Google contact' : 'Contact on this iPhone'}
          />
        ))}
      </Section>
      {contact.sources.some((source) => source.url !== undefined) ? (
        <Section>
          {contact.sources.map((source) =>
            source.url === undefined ? null : (
              <ActionRow
                key={source.url}
                onPress={() => void Linking.openURL(source.url ?? '')}
                testID="birthday-open-google"
                title="Open in Google Contacts"
              />
            ),
          )}
        </Section>
      ) : null}
    </>
  );
}

/**
 * Settings › Notifications › Birthdays › one person. With a birthday
 * (`day`, `month`, `name`): who, when, and their reminders. Without one
 * (`id`): where to add it. A contact that gained a birthday meanwhile is
 * no longer among those without, and the page says so.
 */
export function BirthdayPersonPage() {
  const params = useLocalSearchParams<{
    day?: string;
    id?: string;
    month?: string;
    name?: string;
    year?: string;
  }>();
  const people = useBirthdayPeople();
  const person = personOf(params);
  if (person) {
    return (
      <SettingsPage testID="settings-page-birthday-person">
        <Stack.Screen options={{ title: person.displayName }} />
        <Section>
          <Row
            subtitle={`🎂 ${birthdayMonthDay(person)}${person.year === undefined ? '' : ` · born ${String(person.year)}`}`}
            title={person.displayName}
          />
        </Section>
        <PersonReminders person={person} />
      </SettingsPage>
    );
  }
  const contact = people?.without.find((candidate) => candidate.id === params.id);
  return (
    <SettingsPage testID="settings-page-birthday-person">
      {contact ? (
        <>
          <Stack.Screen options={{ title: contact.displayName }} />
          <WithoutBirthday contact={contact} />
        </>
      ) : people === null ? null : (
        <Footer>This contact has a birthday now, or is no longer in your contacts.</Footer>
      )}
    </SettingsPage>
  );
}
