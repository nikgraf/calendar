import { useUpNext } from '@calendar/app-state';
import { clockTimeParts, type EventRecord, formatClockTime } from '@calendar/core';
import { Button } from '../../ui/Button.tsx';
import { VideoIcon } from '../../ui/icons.tsx';
import type { ColorLookup } from '../colors.ts';
import { useTint } from '../tint.ts';

const startsIn = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  if (minutes <= 0) {
    return 'Now';
  }
  if (minutes < 60) {
    return `In ${minutes} min`;
  }
  const hours = Math.round(minutes / 60);
  return `In ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
};

/**
 * The rail's top card: the next appointment that has not ended, led by its
 * start time in large numerals beside a bar in its calendar's color, with
 * its Join button when it has a meeting link. The card itself is the
 * rail's neutral `fill`, as an invitation's. Clicking it opens the
 * inspector. Nothing is drawn when the day has no appointment left.
 */
export function UpNextCard({
  colorOf,
  onOpen,
  timeZone,
}: {
  colorOf: ColorLookup;
  onOpen: (event: EventRecord) => void;
  timeZone: string;
}) {
  const next = useUpNext(timeZone);
  const tint = useTint();
  if (!next) {
    return null;
  }
  const { event, joinUrl, startsInMs } = next;
  const start = clockTimeParts(event.startUtc, timeZone);
  const color = colorOf(event);
  const soon = startsIn(startsInMs);
  return (
    <section className="px-3 pt-3" data-testid="up-next">
      <div className="rounded-event bg-fill p-3">
        <button
          // One sentence for VoiceOver, in reading order: the large time
          // comes first on screen but belongs after the title.
          aria-label={`Up next, ${soon}: ${event.title}, ${formatClockTime(event.startUtc, timeZone)} to ${formatClockTime(event.endUtc, timeZone)}`}
          className="flex w-full items-stretch gap-2.5 rounded-control text-left"
          data-testid="up-next-open"
          onClick={() => onOpen(event)}
          type="button"
        >
          <span
            className="flex shrink-0 flex-col justify-center text-right"
            data-testid="up-next-start"
          >
            <span className="text-xl leading-6 font-semibold tracking-tight tabular-nums">
              {start.time}
            </span>
            <span className="text-[11px] leading-3.5 font-semibold tracking-wide text-ink-secondary">
              {start.period}
            </span>
          </span>
          <span
            aria-hidden
            className="w-[3px] shrink-0 rounded-full"
            data-color={color}
            data-testid="up-next-color"
            style={{ backgroundColor: tint(color).edge }}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold tracking-wide text-ink-secondary uppercase">
              Up next · {soon}
            </span>
            <span className="mt-0.5 block truncate text-sm font-semibold">{event.title}</span>
            <span className="block text-xs text-ink-secondary tabular-nums">
              Until {formatClockTime(event.endUtc, timeZone)}
            </span>
          </span>
        </button>
        {joinUrl ? (
          <Button
            className="mt-2.5 w-full"
            onClick={() => window.open(joinUrl, '_blank', 'noopener')}
            size="sm"
            variant="primary"
          >
            <VideoIcon size={14} />
            Join meeting
          </Button>
        ) : null}
      </div>
    </section>
  );
}
