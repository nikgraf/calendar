import { CheckIcon, ClockIcon, CrossIcon, MinusIcon, OpenIcon } from './icons.tsx';
import { translator } from '../i18n.ts';
import type { Language } from '../links.ts';

/** How well something works: here, here with a limit, only in Apple Calendar, or not at all. */
export type Status = 'apple' | 'limited' | 'no' | 'works';

const looks = {
  apple: { color: 'bg-event-lilac text-on-event-lilac', icon: OpenIcon },
  limited: { color: 'bg-warning/20 text-warning', icon: MinusIcon },
  no: { color: 'bg-event-blush text-on-event-blush', icon: CrossIcon },
  works: { color: 'bg-event-mint text-on-event-mint', icon: CheckIcon },
} as const;

export const statusColor = (status: Status) => looks[status].color;

const labels = {
  apple: 'accounts.statusApple',
  limited: 'accounts.statusLimited',
  no: 'accounts.statusNo',
  works: 'accounts.statusWorks',
} as const;

export const statusLabel = (lang: Language, status: Status) => translator(lang)(labels[status]);

/** The status as an icon alone, beside text that says it; without one, a clock for what is planned. */
export function StatusDot({ status }: { status: Status | undefined }) {
  const { color, icon: StatusIcon } =
    status === undefined ? { color: 'bg-fill text-ink-secondary', icon: ClockIcon } : looks[status];
  return (
    <span
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full ${color}`}
    >
      <StatusIcon size={14} />
    </span>
  );
}

/** One table cell's answer: the icon, the status in words and what to know about it. */
export function StatusNote({
  lang,
  note,
  status,
}: {
  lang: Language;
  note?: string | undefined;
  status: Status;
}) {
  return (
    <span className="flex items-start gap-2.5">
      <StatusDot status={status} />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{statusLabel(lang, status)}</span>
        {note !== undefined && <span className="text-sm text-ink-secondary">{note}</span>}
      </span>
    </span>
  );
}
