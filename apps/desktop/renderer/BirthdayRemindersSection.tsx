import {
  type BirthdayPaneSelection,
  errorMessage,
  settledBirthdaySelection,
  useBackendMutations,
  useBirthdayOverrideEditor,
  useBirthdayPeople,
  useBirthdayReminderOverrides,
  useBirthdayReminderSettings,
  useLessonTried,
  useSettingsEditor,
} from '@calendar/app-state';
import {
  birthdayMergeKey,
  birthdayMonthDay,
  birthdayPeopleRows,
  type BirthdayPersonRow,
  type BirthdayRecord,
  type BirthdaylessContact,
  type BirthdayReminder,
  type BirthdayReminderOverrides,
  type BirthdayReminderSettings,
  DEVICE_ONLY_SETTING_COPY,
  LISTED_CONTACTS_COPY,
  whereToAddBirthday,
} from '@calendar/core';
import { type ReactNode, useState } from 'react';
import { BirthdayReminderList } from './BirthdayReminderList.tsx';
import { Button } from './ui/Button.tsx';
import { CONTROL_CLASS } from './ui/buttonStyles.ts';

/** A person with a birthday, as far as their reminders need to know them. */
type PersonRef = Pick<BirthdayRecord, 'day' | 'displayName' | 'month' | 'year'>;

/** What the detail beside the list shows. */
type Selection = BirthdayPaneSelection<PersonRef>;

const ROW_CLASS =
  'flex w-full items-center justify-between gap-2 rounded-control px-2 py-1 text-left text-sm';

/** One row of the list: a name, and what to know about it on the right. */
function ListRow({
  detail,
  name,
  onSelect,
  selected,
  testId,
}: {
  detail: string;
  name: string;
  onSelect: () => void;
  selected: boolean;
  testId?: string;
}) {
  return (
    <button
      aria-current={selected || undefined}
      className={`${ROW_CLASS} ${selected ? 'bg-selection font-semibold text-on-selection' : 'text-ink hover:bg-fill'}`}
      data-testid={testId}
      onClick={onSelect}
      type="button"
    >
      <span className="min-w-0 truncate">{name}</span>
      <span className="shrink-0 text-xs font-normal text-ink-secondary">{detail}</span>
    </button>
  );
}

const stateWord = (row: Extract<BirthdayPersonRow, { kind: 'birthday' }>): string =>
  row.state === 'custom' ? ' · own' : row.state === 'off' ? ' · off' : '';

const isPerson = (selection: Selection, person: PersonRef): boolean =>
  selection.kind === 'person' && birthdayMergeKey(selection.person) === birthdayMergeKey(person);

/**
 * The list beside the editor: "Everyone" (the defaults) and the people
 * with reminders of their own. Typing in the field searches the
 * contacts instead, with or without a birthday, so a person can get their
 * own reminders without being found in the calendar first. Not every
 * contact: Maytide keeps those with a birthday or an email address, and
 * the line under an empty search says so.
 */
function PeopleList({
  onQuery,
  onSelect,
  overrides,
  query,
  rows,
  selection,
}: {
  onQuery: (query: string) => void;
  onSelect: (selection: Selection) => void;
  overrides: BirthdayReminderOverrides;
  query: string;
  /** The search's matches; null while the contacts are still being read. */
  rows: ReadonlyArray<BirthdayPersonRow> | null;
  selection: Selection;
}) {
  const searching = query.trim() !== '';
  return (
    <div className="flex shrink-0 flex-col gap-0.5 border-b border-hairline p-2 @[26rem]:w-44 @[26rem]:border-r @[26rem]:border-b-0">
      <input
        aria-label="Search contacts"
        className="mb-1 w-full rounded-control border-0 bg-fill px-2 py-1 text-sm text-ink placeholder:text-ink-secondary"
        data-testid="birthday-people-search"
        onChange={(change) => onQuery(change.target.value)}
        placeholder="Search contacts"
        type="search"
        value={query}
      />
      <div
        className="flex max-h-32 flex-col gap-0.5 overflow-y-auto @[26rem]:max-h-64"
        data-testid="birthday-people"
      >
        {searching ? (
          <>
            {(rows ?? []).map((row) =>
              row.kind === 'birthday' ? (
                <ListRow
                  detail={`${birthdayMonthDay(row.record, 'short')}${stateWord(row)}`}
                  key={`b:${row.record.id}`}
                  name={row.record.displayName}
                  onSelect={() => onSelect({ kind: 'person', person: row.record })}
                  selected={isPerson(selection, row.record)}
                  testId="birthday-person"
                />
              ) : (
                <ListRow
                  // Short: the name beside it is what the row is read for.
                  detail="No date"
                  key={`w:${row.contact.id}`}
                  name={row.contact.displayName}
                  onSelect={() => onSelect({ id: row.contact.id, kind: 'without' })}
                  selected={selection.kind === 'without' && selection.id === row.contact.id}
                  testId="birthday-person"
                />
              ),
            )}
            {rows?.length === 0 ? (
              <p className="px-2 py-1 text-xs text-ink-secondary" data-testid="birthday-no-match">
                No contact matches. {LISTED_CONTACTS_COPY}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <ListRow
              detail="defaults"
              name="Everyone"
              onSelect={() => onSelect({ kind: 'everyone' })}
              selected={selection.kind === 'everyone'}
              testId="birthday-everyone"
            />
            <p className="mt-2 px-2 text-[11px] font-semibold text-ink-secondary uppercase">
              Exceptions
            </p>
            <div className="flex flex-col gap-0.5" data-testid="birthday-overrides">
              {overrides.map((override) => (
                <ListRow
                  detail={birthdayMonthDay(override, 'short')}
                  key={birthdayMergeKey(override)}
                  name={override.displayName}
                  onSelect={() => onSelect({ kind: 'person', person: override })}
                  selected={isPerson(selection, override)}
                  testId="birthday-override"
                />
              ))}
            </div>
            {overrides.length === 0 ? (
              <p className="px-2 py-1 text-xs text-ink-secondary">
                Search for a person to give them reminders of their own.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/** The detail's heading: who, a line about them, and an action on the right. */
function DetailHead({ action, line, title }: { action?: ReactNode; line: string; title: string }) {
  return (
    <div className="mb-2 flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium" data-testid="birthday-detail-title">
          {title}
        </p>
        <p className="text-xs text-ink-secondary">{line}</p>
      </div>
      {action}
    </div>
  );
}

/**
 * One person's reminders: the general ones until a row is changed, then
 * their own (saved at once). "Use defaults" hands them back, and takes
 * the person off the list of exceptions.
 */
function PersonDetail({
  onError,
  onSaved,
  person,
}: {
  onError: (error: unknown) => void;
  /** A change of theirs was stored: the lesson's try, and an older failure's notice is over. */
  onSaved: () => void;
  person: PersonRef;
}) {
  const editor = useBirthdayOverrideEditor(person);
  if (!editor.loaded) {
    return null;
  }
  const run = (save: Promise<void>): Promise<void> => save.then(onSaved, onError);
  return (
    <>
      <DetailHead
        action={
          editor.overridden ? (
            <Button
              data-testid="birthday-person-reset"
              onClick={() => void run(editor.reset())}
              size="xs"
            >
              Use defaults
            </Button>
          ) : undefined
        }
        line={`🎂 ${birthdayMonthDay(person)}${person.year === undefined ? '' : ` · born ${String(person.year)}`}`}
        title={person.displayName}
      />
      <BirthdayReminderList
        onChange={(reminders) => run(editor.save(reminders))}
        reminders={editor.reminders}
      />
      {editor.overridden ? null : (
        <p className="mt-2 text-xs text-ink-secondary">
          The same as everyone. A change here makes them {person.displayName}’s own.
        </p>
      )}
    </>
  );
}

const sourceLine = (source: BirthdaylessContact['sources'][number]): string =>
  source.source === 'google'
    ? `Google contact${source.accountEmail ? ` · ${source.accountEmail}` : ''}`
    : 'Contact on this Mac';

/** A contact with no birthday: why nothing can be set yet, and where the date goes. */
function WithoutDetail({ contact }: { contact: BirthdaylessContact }) {
  return (
    <div data-testid="birthday-without">
      <DetailHead line="No birthday yet" title={contact.displayName} />
      <ul className="flex flex-col gap-0.5 text-sm">
        {contact.sources.map((source) => (
          <li key={`${source.source}:${source.accountEmail ?? ''}:${source.url ?? ''}`}>
            {sourceLine(source)}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-secondary">
        Maytide reads your contacts but does not change them. Add the birthday in{' '}
        {whereToAddBirthday(contact)}, and {contact.displayName} gets reminders like everyone else.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {contact.sources.map((source) =>
          source.url === undefined ? null : (
            <a
              className={`inline-flex h-6 items-center rounded-md px-2 text-xs font-medium text-ink ${CONTROL_CLASS}`}
              data-testid="birthday-open-google"
              href={source.url}
              key={source.url}
              rel="noreferrer"
              target="_blank"
            >
              Open in Google Contacts
            </a>
          ),
        )}
      </div>
    </div>
  );
}

/**
 * Birthday notifications: a list of people beside one editor. "Everyone"
 * holds the reminders every birthday gets, each at its own time of day;
 * a person picked from the list, or found by the search, shows theirs in
 * the same editor. Device-local by design (the first setting that does
 * not sync), and the copy says so. Every change saves through the
 * backend mutation; the atom refetch keeps the controls in step. Turning
 * the reminders on asks macOS for notification permission, and a denial
 * stays visible as a notice.
 */
export function BirthdayRemindersSection() {
  const { setBirthdayReminderSettings } = useBackendMutations();
  const overrides = useBirthdayReminderOverrides() ?? [];
  const people = useBirthdayPeople();
  const [settings, persist] = useSettingsEditor(
    'birthdayReminderSettings',
    useBirthdayReminderSettings(),
    setBirthdayReminderSettings,
  );
  // What the line under the pane says: a save that failed, or that macOS
  // lets no notification through. A later save that works takes back the
  // first; only the general switch's own save knows about the second.
  const [notice, setNotice] = useState<{
    readonly kind: 'blocked' | 'failed';
    readonly text: string;
  } | null>(null);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<Selection>({ kind: 'everyone' });
  const tried = useLessonTried();

  if (!settings) {
    return null;
  }
  const save = (next: Partial<BirthdayReminderSettings>): Promise<void> =>
    persist(next).then(
      ({ notificationsGranted }) => {
        tried();
        setNotice(
          notificationsGranted
            ? null
            : {
                kind: 'blocked',
                text: 'Notifications are off — allow Maytide in System Settings › Notifications.',
              },
        );
      },
      (error: unknown) => setNotice({ kind: 'failed', text: errorMessage(error) }),
    );
  const fail = (error: unknown) => setNotice({ kind: 'failed', text: errorMessage(error) });
  const personSaved = () => {
    tried();
    setNotice((current) => (current?.kind === 'failed' ? null : current));
  };
  if (settledBirthdaySelection(selection, people) !== selection) {
    // Render-phase state adjustment (the React "derive from props" pattern):
    // a contact that gained a birthday (or left the address book) is no
    // longer among those without one. Back to everyone, in the list too.
    setSelection({ kind: 'everyone' });
  }
  const without =
    selection.kind === 'without'
      ? people?.without.find((contact) => contact.id === selection.id)
      : undefined;
  return (
    <section className="rounded-popover bg-surface-subtle p-4">
      <h2 className="font-medium">Birthday reminders</h2>
      <p className="mt-1 text-sm text-ink-secondary">
        A notification for every contact birthday, at each time you pick.
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input
          aria-label="Remind me about birthdays"
          checked={settings.enabled}
          onChange={(change) => void save({ enabled: change.target.checked })}
          type="checkbox"
        />
        Remind me about birthdays
      </label>
      {/* Side by side where there is room (Settings); the people above
          their reminders where there is not (the Alerts lesson's panel). */}
      <div
        className="@container mt-3 overflow-hidden rounded-lg border border-hairline bg-surface"
        data-testid="birthday-reminders-pane"
      >
        <div className="flex flex-col @[26rem]:flex-row">
          <PeopleList
            onQuery={setQuery}
            onSelect={setSelection}
            overrides={overrides}
            query={query}
            rows={people ? birthdayPeopleRows(people, overrides, query) : null}
            selection={selection}
          />
          <div className="min-h-56 min-w-0 flex-1 p-3" data-testid="birthday-detail-pane">
            {selection.kind === 'person' ? (
              <PersonDetail
                key={birthdayMergeKey(selection.person)}
                onError={fail}
                onSaved={personSaved}
                person={selection.person}
              />
            ) : without ? (
              <WithoutDetail contact={without} />
            ) : (
              <>
                <DetailHead
                  line="Every birthday in your contacts, unless a person has reminders of their own."
                  title="Everyone"
                />
                <BirthdayReminderList
                  disabled={!settings.enabled}
                  onChange={(reminders: ReadonlyArray<BirthdayReminder>) => save({ reminders })}
                  reminders={settings.reminders}
                />
              </>
            )}
          </div>
        </div>
      </div>
      {notice ? (
        <p className="mt-3 text-sm text-warning" data-testid="birthday-notice" role="status">
          {notice.text}
        </p>
      ) : null}
      <p className="mt-3 text-xs text-ink-secondary" data-testid="birthday-device-only">
        {DEVICE_ONLY_SETTING_COPY} Reminders arrive while Maytide is running.
      </p>
    </section>
  );
}
