import {
  type GuideExample,
  type GuideNames,
  guideChips,
  guideIntro,
  guideSections,
  guideTips,
  type NameReading,
  nameReadingNote,
} from '@calendar/ai';
import { useEffect, useRef } from 'react';
import { ChevronLeftIcon, ListIcon } from '../../ui/icons.tsx';

/** An example to try: the words, and what they show under them. */
const EXAMPLE =
  'flex w-full flex-col gap-0.5 rounded-lg bg-fill px-3 py-2 text-left text-sm text-ink not-disabled:hover:bg-hairline disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

/**
 * The empty conversation's examples (`guideChips`): a click puts one in
 * the field, to send or change first.
 */
export function GuideChips({
  disabled,
  names,
  onPick,
}: {
  /** A phrase is on its way: its words would go over a pick (`canSay`). */
  readonly disabled: boolean;
  readonly names: GuideNames;
  readonly onPick: (words: string) => void;
}) {
  return (
    <div className="flex w-full flex-col gap-1.5" data-testid="assistant-examples">
      {guideChips(names).map((example) => (
        <button
          className={EXAMPLE}
          data-testid="assistant-example"
          disabled={disabled}
          key={example.words}
          onClick={() => onPick(example.words)}
          type="button"
        >
          {example.words}
        </button>
      ))}
    </div>
  );
}

/** A calendar's or a list's color, by its name. */
type ColorOf = (kind: 'calendar' | 'list', name: string) => string | undefined;

function NameRows({
  colorOf,
  kind,
  readings,
}: {
  readonly colorOf: ColorOf;
  readonly kind: 'calendar' | 'list';
  readonly readings: ReadonlyArray<NameReading>;
}) {
  return readings.map((reading) => {
    const note = nameReadingNote(reading.kind);
    const color = colorOf(kind, reading.name);
    return (
      <li
        className="flex items-start gap-2.5 border-b border-hairline px-3 py-2 last:border-b-0"
        data-kind={reading.kind}
        data-testid="assistant-guide-name"
        key={`${kind}:${reading.name}`}
      >
        {kind === 'list' ? (
          <ListIcon
            className="mt-0.5 shrink-0 text-ink-secondary"
            size={14}
            style={color === undefined ? undefined : { color }}
          />
        ) : (
          <span
            className="mt-1.5 size-2.5 shrink-0 rounded-full bg-hairline-strong"
            style={color === undefined ? undefined : { backgroundColor: color }}
          />
        )}
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium break-words">{reading.name}</span>
          {note === undefined ? null : <span className="text-xs text-warning">{note}</span>}
        </div>
      </li>
    );
  });
}

function Example({
  disabled,
  example,
  onPick,
}: {
  readonly disabled: boolean;
  readonly example: GuideExample;
  readonly onPick: ((words: string) => void) | undefined;
}) {
  const shows =
    example.shows === undefined ? null : (
      <span className="text-xs text-ink-secondary">{example.shows}</span>
    );
  return onPick === undefined ? (
    <div className="flex flex-col gap-0.5 px-1 text-sm">
      <span>“{example.words}”</span>
      {shows}
    </div>
  ) : (
    <button
      className={EXAMPLE}
      data-testid="assistant-guide-example"
      disabled={disabled}
      onClick={() => onPick(example.words)}
      type="button"
    >
      <span>{example.words}</span>
      {shows}
    </button>
  );
}

const SECTION_TITLE = 'text-xs font-semibold tracking-wide text-ink-secondary uppercase';

/**
 * What can be said to the Assistant (`guideSections`), in the
 * conversation's place: the calendars and lists it is told of, examples
 * to try (a click puts one in the field and goes back), what to say once
 * it answered, find a time, Ask, and what words do best.
 */
export function AssistantGuide({
  colorOf,
  disabled,
  names,
  onBack,
  onPick,
}: {
  readonly colorOf: ColorOf;
  /** A phrase is on its way: its words would go over a pick (`canSay`). */
  readonly disabled: boolean;
  readonly names: GuideNames;
  readonly onBack: () => void;
  readonly onPick: (words: string) => void;
}) {
  const hasNames = names.calendars.length > 0 || names.lists.length > 0;
  // The link that opened it is gone with the empty conversation: the focus comes here.
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-1 pb-4"
      data-testid="assistant-guide"
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <button
            aria-label="Back to the Assistant"
            className="-ml-1.5 flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-fill focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
            data-testid="assistant-guide-back"
            onClick={onBack}
            ref={back}
            type="button"
          >
            <ChevronLeftIcon size={16} />
          </button>
          <h3 className="text-base font-semibold">What you can say</h3>
        </div>
        <p className="text-xs text-ink-secondary">{guideIntro('Mac')}</p>
      </div>
      {hasNames ? (
        <section className="flex flex-col gap-1.5">
          <h4 className={SECTION_TITLE}>Your calendars and lists</h4>
          <p className="text-xs text-ink-secondary">
            The Assistant knows these names. Say one to put an entry there.
          </p>
          <ul className="flex flex-col rounded-lg border border-hairline bg-surface-subtle">
            <NameRows colorOf={colorOf} kind="calendar" readings={names.calendars} />
            <NameRows colorOf={colorOf} kind="list" readings={names.lists} />
          </ul>
        </section>
      ) : null}
      {guideSections('Mac').map((section) => (
        <section className="flex flex-col gap-1.5" key={section.title}>
          <h4 className={SECTION_TITLE}>{section.title}</h4>
          {section.note === undefined ? null : (
            <p className="text-xs text-ink-secondary">{section.note}</p>
          )}
          {section.examples.map((example) => (
            <Example
              disabled={disabled}
              example={example}
              key={example.words}
              onPick={section.tryable ? onPick : undefined}
            />
          ))}
        </section>
      ))}
      <section className="flex flex-col gap-1.5">
        <h4 className={SECTION_TITLE}>Words that work best</h4>
        {guideTips('Mac').map((tip) => (
          <p className="text-sm" key={tip.lead}>
            <span className="font-semibold">{tip.lead}</span> {tip.text}
          </p>
        ))}
      </section>
    </div>
  );
}
