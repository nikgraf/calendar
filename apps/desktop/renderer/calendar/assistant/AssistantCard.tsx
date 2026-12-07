import {
  type CardLine,
  cardLines,
  type Draft,
  type DraftKeeps,
  type FieldChange,
} from '@calendar/app-state';
import { geoMatches, openInMapsUrl } from '@calendar/core';
import type { ReactNode } from 'react';
import {
  AlertIcon,
  BellIcon,
  ClockIcon,
  GlobeIcon,
  type IconProps,
  MapPinIcon,
  PencilIcon,
  RepeatIcon,
  UsersIcon,
} from '../../ui/icons.tsx';
import { PlaceMap } from './PlaceMap.tsx';

/** The card's map: a street around the place, short enough to keep the card a card. */
const MAP_HEIGHT = 120;

/** What a step changed, on the card: the `highlight` tint the form marks its fields with. */
const MARK = 'rounded bg-highlight px-1 font-semibold';

/**
 * The notes on a card: their first two lines, since a capture's notes are
 * the whole text it read. Not a flex row like the other lines: the clamp
 * needs the line's own box, so what the notes read before follows inline.
 */
const NOTES_LINE = 'line-clamp-2 [&>*+*]:ml-2';

const ICONS: Partial<Record<CardLine['field'], (props: IconProps) => ReactNode>> = {
  alert: BellIcon,
  guests: UsersIcon,
  location: MapPinIcon,
  notes: PencilIcon,
  priority: AlertIcon,
  reminders: BellIcon,
  repeat: RepeatIcon,
  url: GlobeIcon,
};

/**
 * A line's value: marked when the step changed it, with what it read
 * before struck through after it. Guests are listed one by one, so only
 * the ones the step invited are marked.
 */
function Value({ line }: { readonly line: CardLine }) {
  if (line.names && line.added) {
    const { added, names } = line;
    return (
      <span data-changed="">
        {names.map((name, index) => (
          <span key={name}>
            {index > 0 ? ', ' : ''}
            <span className={added.includes(name) ? MARK : ''}>{name}</span>
          </span>
        ))}
      </span>
    );
  }
  return (
    <>
      <span className={line.changed ? MARK : ''} data-changed={line.changed ? '' : undefined}>
        {line.text}
      </span>
      {line.was === undefined ? null : (
        <span className="text-ink-secondary line-through">{line.was}</span>
      )}
    </>
  );
}

/**
 * An item as the assistant answers with it: where it goes, its title, the
 * day and the hours, then whatever else it holds (`cardLines`) — each
 * field the step changed marked, the old value struck through beside it.
 * With `map`, the place it holds on a map under them, a click away from
 * Maps — kept out while the Assistant asks which place, whose own map
 * shows them all. `label` names the version; `footer` holds what can be
 * done about it.
 */
export function AssistantCard({
  changes,
  color,
  container,
  draft,
  footer,
  keeps,
  label,
  map = false,
}: {
  /** What the step the card is of did to the draft; empty marks nothing. */
  readonly changes: ReadonlyArray<FieldChange>;
  /** The calendar's or list's color, when it has one. */
  readonly color?: string | undefined;
  /** The calendar or list the item goes to, by name. */
  readonly container?: string | undefined;
  readonly draft: Draft;
  readonly footer?: ReactNode;
  /** What is saved where the draft goes (`DraftKeeps`): the card shows no time or guests that are not. */
  readonly keeps?: DraftKeeps | undefined;
  readonly label: string;
  /** Show the place the draft holds on a map (none while its place is asked about). */
  readonly map?: boolean | undefined;
}) {
  const lines = cardLines(draft, changes, keeps);
  const when = lines.filter((line) => line.field === 'date' || line.field === 'time');
  const rest = lines.filter((line) => line.field !== 'date' && line.field !== 'time');
  const retitled = changes.some((change) => change.field === 'title');
  const geo = draft.item.kind === 'event' ? draft.extras?.geo : undefined;
  const place =
    map && draft.item.kind === 'event' && geoMatches(geo, draft.item.prefill.location)
      ? geo
      : undefined;
  return (
    <div
      className="flex flex-col gap-2 rounded-popover bg-surface p-3 shadow-sm ring-1 ring-hairline"
      data-draft={draft.id}
      data-testid="assistant-card"
    >
      <div className="flex items-center justify-between gap-2 text-xs text-ink-secondary">
        <span className="flex min-w-0 items-center gap-1.5">
          {color ? (
            <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          ) : null}
          <span className="truncate" data-testid="assistant-card-container">
            {container ?? (draft.item.kind === 'task' ? 'To-do' : 'Event')}
          </span>
        </span>
        <span className="shrink-0 font-semibold tracking-wide uppercase">{label}</span>
      </div>
      <p
        className="text-base leading-snug font-semibold"
        data-switch-anchor
        data-testid="assistant-card-title"
      >
        <span className={retitled ? MARK : ''} data-changed={retitled ? '' : undefined}>
          {draft.item.prefill.title || 'Untitled'}
        </span>
      </p>
      <div className="flex items-start gap-2 text-sm">
        <ClockIcon className="mt-0.5 shrink-0 text-ink-secondary" size={15} />
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {when.map((line) => (
            <span
              className="flex items-center gap-2"
              data-testid={`assistant-card-${line.field}`}
              key={line.field}
            >
              <Value line={line} />
            </span>
          ))}
        </div>
      </div>
      {rest.map((line) => {
        const LineIcon = ICONS[line.field] ?? PencilIcon;
        return (
          <div className="flex items-start gap-2 text-sm" key={line.field}>
            <LineIcon className="mt-0.5 shrink-0 text-ink-secondary" size={15} />
            <span
              className={`min-w-0 [overflow-wrap:anywhere] ${
                line.field === 'notes' ? NOTES_LINE : 'flex flex-wrap items-center gap-x-2 gap-y-1'
              }`}
              data-testid={`assistant-card-${line.field}`}
            >
              <Value line={line} />
            </span>
          </div>
        );
      })}
      {place ? (
        <PlaceMap
          height={MAP_HEIGHT}
          label={place.name ?? place.source}
          names={[place.name ?? place.source]}
          numbered={false}
          onOpen={() => window.open(openInMapsUrl(place), '_blank', 'noopener')}
          places={[place]}
          testId="assistant-card-map"
        />
      ) : null}
      {footer}
    </div>
  );
}
