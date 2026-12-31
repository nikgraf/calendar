import type { ReactNode } from 'react';
import { ConnectionDiagram } from './ConnectionDiagram.tsx';
import { type Status, statusColor, StatusDot, statusLabel, StatusNote } from './Status.tsx';
import { translator } from '../i18n.ts';
import { type Language, pages } from '../links.ts';

const container = 'mx-auto max-w-[1040px] px-6 sm:px-8';
const h2 =
  'm-0 text-[clamp(26px,2.8vw,34px)] leading-[1.15] font-semibold tracking-[-0.02em] text-balance';
const lead = 'm-0 max-w-[720px] text-[17px] text-ink-secondary text-pretty';
const card = 'rounded-popover border border-hairline bg-surface p-6';

const statuses = ['works', 'limited', 'apple', 'no'] as const;

/**
 * What the app does with an event that arrives through Apple Calendar.
 * Google does all of it; `docs/google-sync-and-testing.md` has why
 * EventKit does not. `note` marks the rows whose Apple cell says more.
 */
const groups = [
  {
    key: 'groupEvents',
    rows: [
      { key: 'see', note: false, status: 'works' },
      { key: 'edit', note: false, status: 'works' },
      { key: 'repeat', note: true, status: 'works' },
      { key: 'slot', note: false, status: 'works' },
      { key: 'offline', note: true, status: 'works' },
    ],
  },
  {
    key: 'groupInvitations',
    rows: [
      { key: 'invitations', note: true, status: 'limited' },
      { key: 'answer', note: true, status: 'apple' },
      { key: 'guests', note: true, status: 'apple' },
      { key: 'replies', note: false, status: 'works' },
    ],
  },
  {
    key: 'groupMore',
    rows: [
      { key: 'alerts', note: true, status: 'limited' },
      { key: 'search', note: true, status: 'limited' },
      { key: 'create', note: true, status: 'limited' },
      { key: 'mirror', note: true, status: 'limited' },
      { key: 'conflict', note: true, status: 'no' },
    ],
  },
] as const;

const rows = groups.flatMap((group): ReadonlyArray<{ readonly status: Status }> => group.rows);

const moves = [
  { apple: 'moveLost', google: 'moveLost', key: 'moveGuests' },
  { apple: 'moveSilent', google: 'moveLost', key: 'moveRooms' },
  { apple: 'moveSilent', google: 'moveSilent', key: 'moveAttachments' },
  // Deleted dates and those changed years ahead are not counted (`countAppleChangedOccurrences`).
  { apple: 'moveLost', google: 'moveMaybeSilent', key: 'moveChanged' },
  // Silent when the reminders are the Google calendar's defaults (`moveLoss`).
  { apple: 'moveMaybeSilent', google: 'moveNone', key: 'moveEmail' },
  // The bridge reads only alerts at or before the start, so the app never sees the others.
  { apple: 'moveNone', google: 'moveSilent', key: 'moveAlerts' },
  { apple: 'moveLost', google: 'moveSilent', key: 'movePrivate' },
  { apple: 'moveSome', google: 'moveKept', key: 'moveFree' },
  { apple: 'moveSilent', google: 'moveNone', key: 'moveColor' },
] as const;

const moveStatus = {
  moveKept: 'works',
  moveLost: 'no',
  moveMaybeSilent: 'no',
  moveNone: undefined,
  moveSilent: 'no',
  moveSome: 'limited',
} as const;

function Section({
  children,
  id,
  intro,
  title,
}: {
  children: ReactNode;
  id: string;
  intro?: string;
  title: string;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-8" id={id}>
      <div className="flex flex-col gap-3">
        <h2 className={h2} id={`${id}-title`}>
          {title}
        </h2>
        {intro !== undefined && <p className={lead}>{intro}</p>}
      </div>
      {children}
    </section>
  );
}

/** The table's rows counted by status: one bar, and the numbers in words below it. */
function Summary({ lang }: { lang: Language }) {
  const counts = statuses.map((status) => ({
    count: rows.filter((row) => row.status === status).length,
    status,
  }));
  return (
    <div className="flex flex-col gap-5">
      <div aria-hidden="true" className="flex h-12 gap-1">
        {counts.map(({ count, status }) => (
          <span
            className={`flex items-center justify-center rounded-event font-semibold ${statusColor(status)}`}
            key={status}
            style={{ flexGrow: count }}
          >
            {count}
          </span>
        ))}
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-8 gap-y-3 p-0">
        {counts.map(({ count, status }) => (
          <li className="flex items-center gap-2.5" key={status}>
            <StatusDot status={status} />
            <span>
              <strong className="font-semibold">{count}</strong> {statusLabel(lang, status)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* On a phone each row is a grid: what it is about on top, the two answers side by side. */
const headCell = 'px-4 py-3 text-left text-sm font-semibold sm:px-5';
const cell = 'hyphens-auto wrap-anywhere px-4 pt-1 pb-4 align-top text-[15px] sm:px-5 sm:py-4';
const rowHead =
  'px-4 pt-4 pb-2 text-left align-top font-medium max-sm:col-span-2 sm:w-[34%] sm:px-5 sm:pb-4';
const rowGrid = 'border-t border-hairline max-sm:grid max-sm:grid-cols-2';

function Table({
  children,
  first,
  labelledBy,
  second,
  what,
}: {
  children: ReactNode;
  first: string;
  labelledBy: string;
  second: string;
  what: string;
}) {
  return (
    <div className="overflow-hidden rounded-popover border border-hairline bg-surface">
      <table aria-labelledby={labelledBy} className="w-full border-collapse max-sm:block">
        <thead className="bg-surface-subtle max-sm:block">
          <tr className="max-sm:grid max-sm:grid-cols-2">
            <th className={`${headCell} max-sm:sr-only`} scope="col">
              {what}
            </th>
            <th className={headCell} scope="col">
              {first}
            </th>
            <th className={headCell} scope="col">
              {second}
            </th>
          </tr>
        </thead>
        {children}
      </table>
    </div>
  );
}

function FeatureTable({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <Table
      first={t('accounts.tableGoogle')}
      labelledBy="table-title"
      second={t('accounts.tableApple')}
      what={t('accounts.tableFeature')}
    >
      {groups.map((group) => (
        <tbody className="max-sm:block" key={group.key}>
          <tr className="border-t border-hairline max-sm:block">
            <th
              className="bg-fill px-4 py-2 text-left text-sm font-medium text-ink-secondary max-sm:block sm:px-5"
              colSpan={3}
              scope="rowgroup"
            >
              {t(`accounts.${group.key}`)}
            </th>
          </tr>
          {group.rows.map((row) => (
            <tr className={rowGrid} key={row.key}>
              <th className={rowHead} scope="row">
                {t(`accounts.${row.key}Title`)}
              </th>
              <td className={cell}>
                <StatusNote
                  lang={lang}
                  note={row.key === 'offline' ? t('accounts.offlineGoogle') : undefined}
                  status="works"
                />
              </td>
              <td className={cell}>
                <StatusNote
                  lang={lang}
                  note={row.note ? t(`accounts.${row.key}Apple`) : undefined}
                  status={row.status}
                />
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </Table>
  );
}

function MoveTable({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <Table
      first={t('accounts.moveToApple')}
      labelledBy="moving-title"
      second={t('accounts.moveToGoogle')}
      what={t('accounts.moveDetail')}
    >
      <tbody className="max-sm:block">
        {moves.map((move) => (
          <tr className={rowGrid} key={move.key}>
            <th className={rowHead} scope="row">
              {t(`accounts.${move.key}`)}
            </th>
            {([move.apple, move.google] as const).map((outcome, index) => (
              <td className={cell} key={index === 0 ? 'apple' : 'google'}>
                {moveStatus[outcome] === undefined ? (
                  <span className="text-ink-secondary">{t(`accounts.${outcome}`)}</span>
                ) : (
                  <span className="flex items-start gap-2.5">
                    <StatusDot status={moveStatus[outcome]} />
                    <span className="min-w-0">{t(`accounts.${outcome}`)}</span>
                  </span>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** The way an answer takes, one numbered step under another. `extra` marks the detour. */
function Flow({
  extra,
  extraLabel,
  steps,
  title,
}: {
  extra?: number;
  extraLabel: string;
  steps: ReadonlyArray<string>;
  title: string;
}) {
  return (
    <div className={`flex flex-col gap-5 ${card}`}>
      <h3 className="m-0 text-lg font-semibold">{title}</h3>
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {steps.map((step, index) => (
          <li className="flex items-start gap-3" key={step}>
            <span
              aria-hidden="true"
              className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${index === extra ? statusColor('apple') : 'bg-fill'}`}
            >
              {index + 1}
            </span>
            <span className="mt-0.5 flex min-w-0 flex-col">
              {step}
              {index === extra && <span className="text-sm text-ink-secondary">{extraLabel}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Points({
  points,
  status,
  title,
}: {
  points: ReadonlyArray<{ readonly body: string; readonly title: string }>;
  status: Status;
  title: string;
}) {
  return (
    <div className={`flex flex-col gap-5 ${card}`}>
      <h3 className="m-0 text-lg font-semibold">{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {points.map((point) => (
          <li className="flex items-start gap-3" key={point.title}>
            <StatusDot status={status} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <strong className="font-semibold">{point.title}</strong>
              <span className="text-[15px] text-ink-secondary">{point.body}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const pair = 'grid grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))] gap-4';

/** Outlook, Exchange and CalDAV through Apple Calendar: what works, what doesn't and how to set it up. */
export function AccountsPage({ lang }: { lang: Language }) {
  const t = translator(lang);
  return (
    <div className={`${container} flex flex-col gap-20 py-16 sm:gap-24 sm:py-20`}>
      <div className="flex flex-col gap-10">
        <div className="flex flex-col gap-5">
          <h1 className="m-0 max-w-[820px] text-[clamp(34px,4vw,48px)] leading-[1.08] font-semibold tracking-[-0.03em] text-balance">
            {t('accounts.heading')}
          </h1>
          <p className="m-0 max-w-[720px] text-lg text-ink-secondary text-pretty">
            {t('accounts.intro')}
          </p>
        </div>
        <ConnectionDiagram lang={lang} />
      </div>

      <Section
        id="summary"
        intro={t('accounts.summaryIntro', { total: rows.length })}
        title={t('accounts.summaryTitle')}
      >
        <Summary lang={lang} />
      </Section>

      <Section id="table" intro={t('accounts.tableIntro')} title={t('accounts.tableTitle')}>
        <FeatureTable lang={lang} />
      </Section>

      <Section
        id="invitations"
        intro={t('accounts.answerSectionIntro')}
        title={t('accounts.answerSectionTitle')}
      >
        <div className={pair}>
          <Flow
            extraLabel={t('accounts.flowExtra')}
            steps={[
              t('accounts.flowGoogle1'),
              t('accounts.flowGoogle2'),
              t('accounts.flowGoogle3'),
            ]}
            title={t('accounts.tableGoogle')}
          />
          <Flow
            extra={1}
            extraLabel={t('accounts.flowExtra')}
            steps={[
              t('accounts.flowApple1'),
              t('accounts.flowApple2'),
              t('accounts.flowApple3'),
              t('accounts.flowApple4'),
            ]}
            title={t('accounts.tableApple')}
          />
        </div>
        <p className="m-0 text-sm text-ink-secondary">{t('accounts.answerNote')}</p>
      </Section>

      <Section id="compare" title={t('accounts.compareTitle')}>
        <div className={pair}>
          <Points
            points={([1, 2, 3] as const).map((index) => ({
              body: t(`accounts.better${index}Body`),
              title: t(`accounts.better${index}Title`),
            }))}
            status="works"
            title={t('accounts.betterTitle')}
          />
          <Points
            points={([1, 2, 3] as const).map((index) => ({
              body: t(`accounts.worse${index}Body`),
              title: t(`accounts.worse${index}Title`),
            }))}
            status="limited"
            title={t('accounts.worseTitle')}
          />
        </div>
      </Section>

      <Section id="moving" intro={t('accounts.moveIntro')} title={t('accounts.moveTitle')}>
        <MoveTable lang={lang} />
      </Section>

      <Section id="setup" title={t('accounts.setupTitle')}>
        <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-4 p-0">
          {([1, 2, 3] as const).map((index) => (
            <li className={`flex flex-col gap-3 ${card}`} key={index}>
              <span
                aria-hidden="true"
                className="inline-flex size-8 items-center justify-center rounded-full bg-primary font-semibold text-on-primary"
              >
                {index}
              </span>
              <h3 className="m-0 text-lg font-semibold">{t(`accounts.setup${index}Title`)}</h3>
              {index === 2 ? (
                <p className="m-0 text-[15px] text-ink-secondary">{t('accounts.setup2Body')}</p>
              ) : (
                <dl className="m-0 flex flex-col gap-3 text-[15px]">
                  <div>
                    <dt className="font-medium">Mac</dt>
                    <dd className="m-0 text-ink-secondary">{t(`accounts.setup${index}Mac`)}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">iPhone</dt>
                    <dd className="m-0 text-ink-secondary">{t(`accounts.setup${index}Iphone`)}</dd>
                  </div>
                </dl>
              )}
            </li>
          ))}
        </ol>
        <p className={lead}>{t('accounts.setupNote')}</p>
      </Section>

      <Section id="next" intro={t('accounts.nextBody')} title={t('accounts.nextTitle')}>
        <a
          className="self-start font-medium underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink"
          href={`${pages.home[lang]}#roadmap`}
        >
          {t('accounts.nextLink')}
        </a>
      </Section>
    </div>
  );
}
