import {
  CONVERT_SCOPE_HINT,
  eventReadout,
  RSVP_OPTIONS,
  SCOPE_OPTIONS,
  useAwaitingReply,
  useEventEditorModel,
  useEventPlace,
  useMoveConfirmation,
  useTimeZones,
} from '@calendar/app-state';
import {
  type CalendarInfo,
  draftZoneRanges,
  type EventRecord,
  answersInApp,
  formatPlainTime,
  invitationOrganizer,
  type RecurringScope,
  type RsvpResponse,
  seriesConvertsAt,
  Temporal,
  utcMsToPlainDate,
} from '@calendar/core';
import { type Ref, useImperativeHandle, useRef, useState } from 'react';
import { Button } from '../../ui/Button.tsx';
import { firstClicksOnly } from '../../ui/firstClick.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import {
  ChevronLeftIcon,
  EnvelopeIcon,
  MapPinIcon,
  RepeatIcon,
  UsersIcon,
  VideoIcon,
  XIcon,
} from '../../ui/icons.tsx';
import type { ScreenPoint } from '../../ui/popoverPlacement.ts';
import { SegmentedControl } from '../../ui/SegmentedControl.tsx';
import { DeleteConfirm, deleteDetail, type DeleteFrom, locateDelete } from '../DeleteConfirm.tsx';
import { InviteeName } from '../InviteeName.tsx';
import { LocationMap } from '../LocationMap.tsx';
import { ZoneLines } from '../ZoneLines.tsx';

const STATUS_LABEL: Record<string, string> = {
  accepted: 'accepted',
  declined: 'declined',
  needsAction: 'no reply',
  tentative: 'maybe',
};

/** What the calendar asks of the open inspector from outside it. */
export interface InspectorActions {
  /**
   * The Delete key on the calendar: asks before deleting, beside the
   * event's block on the grid, or over the Delete button when the block
   * is not on show. `pointer` is where the pointer rests: the question
   * keeps off it.
   */
  readonly askDelete: (pointer: ScreenPoint | null) => void;
}

/**
 * The read-first view of an event, in the side panel: a click on the
 * grid or a search result opens it, Edit opens the editor. It answers the
 * quick questions without a form — when, where, who, the meeting link,
 * the notes — and carries the two actions that need no form: RSVP and
 * Delete, which asks first in a popover (`DeleteConfirm`) and, when the
 * event repeats, asks there which events go.
 *
 * `event` is the record as it is now — the panel follows it through
 * refreshes — so everything shown is read from it. The editor model seeds
 * its fields once, when it mounts; it is here for the actions and their
 * state (the scope, the reply just given, an error).
 */
export function EventInspector({
  actions,
  calendars,
  event,
  onBack,
  onClose,
  onConvert,
  onDeleted,
  onEdit,
  timeZone,
}: {
  /** Filled in while the inspector is open: the calendar's Delete key goes through it. */
  actions?: Ref<InspectorActions> | undefined;
  calendars: ReadonlyArray<CalendarInfo>;
  event: EventRecord;
  /** Opened from search: "Results" goes back there. */
  onBack?: (() => void) | undefined;
  onClose: () => void;
  /**
   * Convert to a task: opens the editor in task mode. `scope` is the one
   * the inspector holds — a series converts whole, or this occurrence.
   */
  onConvert: (scope: RecurringScope) => void;
  /** Delete went through, with this scope: the event is gone, and with a series' scope its siblings. */
  onDeleted: (scope: RecurringScope) => void;
  onEdit: () => void;
  timeZone: string;
}) {
  const moveConfirmation = useMoveConfirmation();
  // The scope a series' delete was answered with, in its question.
  const answeredScope = useRef<RecurringScope | null>(null);
  const model = useEventEditorModel({
    calendars,
    confirm: moveConfirmation.request,
    // Called only after Delete: a series' question was answered with the
    // scope the delete ran with; any other event goes whole.
    onClose: () => onDeleted(answeredScope.current ?? model.scope),
    seed: { event, initialDate: Temporal.PlainDate.from(utcMsToPlainDate(event.startUtc)) },
    timeZone,
  });
  const place = useEventPlace(event);
  const awaitingReply = useAwaitingReply();
  const { secondary: secondaryZones } = useTimeZones();
  const {
    busy,
    canRsvp,
    error,
    isRecurring,
    joinUrl,
    readOnly,
    remove,
    respond,
    rsvp,
    scope,
    setScope,
  } = model;
  // What the delete's question points at: the block for the key, the button for a click on it.
  const deleteButton = useRef<HTMLButtonElement>(null);
  const [asked, setAsked] = useState<{
    readonly from: DeleteFrom;
    readonly pointer: ScreenPoint | null;
  }>({ from: 'button', pointer: null });
  const askDelete = (from: DeleteFrom, pointer: ScreenPoint | null) => {
    if (readOnly) {
      return;
    }
    setAsked({ from, pointer });
    void remove();
  };
  useImperativeHandle(actions, () => ({
    askDelete: (pointer) => askDelete('block', pointer),
  }));
  // The inspector's model only ever asks before a delete.
  const deleteRequest =
    moveConfirmation.pending?.kind === 'delete' ? moveConfirmation.pending : null;
  // An invitation not answered yet, on the user's own calendar (a
  // coworker's lists the coworker as `self`): its answer moves up, under
  // the time.
  const awaiting = canRsvp && rsvp === 'needsAction' && awaitingReply(event);
  // An Apple calendar's: answered in Calendar.app, EventKit cannot write it.
  const awaitingInCalendar = !answersInApp(event) && awaitingReply(event);
  const organizer = invitationOrganizer(event);
  // A series converts whole or one occurrence at a time, never "this and following".
  const convertBlocked = isRecurring && !seriesConvertsAt(event, scope);
  const { attendees, date, description, endTime, isAllDay, location, startTime, title } =
    eventReadout(event, timeZone);
  const calendar = calendars.find(
    (candidate) => candidate.accountId === event.accountId && candidate.id === event.calendarId,
  );
  const day = Temporal.PlainDate.from(date).toLocaleString('en-US', {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
  });
  const zoneLines = draftZoneRanges(
    { date, endTime, isAllDay, startTime },
    timeZone,
    secondaryZones,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="inspector">
      {onBack ? (
        <div className="px-2 pt-2">
          <Button data-testid="inspector-back" onClick={onBack} size="sm">
            <ChevronLeftIcon size={14} />
            Results
          </Button>
        </div>
      ) : null}
      <div className="flex items-center gap-2 px-4 pt-3">
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: calendar?.colorHex ?? 'var(--border-strong)' }}
        />
        <span className="min-w-0 flex-1 truncate text-xs text-ink-secondary">
          {calendar?.summary ?? 'Calendar'}
        </span>
        <IconButton data-testid="inspector-close" label="Close" onClick={onClose} size="sm">
          <XIcon size={14} />
        </IconButton>
      </div>
      {/* An answered invitation's card goes, and what follows it comes up
          under the pointer: a double click on Decline would pick All events,
          one on Accept could join the meeting. */}
      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-2 pb-4"
        onClickCapture={firstClicksOnly}
      >
        <h2 className="text-lg leading-tight font-semibold" data-testid="inspector-title">
          {title}
        </h2>
        <div className="text-sm">
          <p>{day}</p>
          <p className="text-ink-secondary">
            {isAllDay ? 'All day' : `${formatPlainTime(startTime)} – ${formatPlainTime(endTime)}`}
          </p>
          {zoneLines ? <ZoneLines lines={zoneLines} /> : null}
        </div>
        {awaitingInCalendar ? (
          <div className="flex flex-col gap-2" data-testid="inspector-invitation">
            <p className="flex items-center gap-1.5 text-sm">
              <EnvelopeIcon className="shrink-0 text-ink-secondary" size={14} />
              {organizer ? `${organizer} invited you` : 'You are invited'}
            </p>
            <Button
              className="w-full"
              data-testid="inspector-open-calendar"
              onClick={() =>
                void window.calendarBridge.appleCalendarOpen(
                  event.recurringEventId ?? event.id,
                  event.originalStartUtc,
                )
              }
              variant="primary"
            >
              Answer in Calendar
            </Button>
          </div>
        ) : null}
        {awaiting ? (
          // While unanswered, the answer is the first thing after the time.
          <div className="flex flex-col gap-2" data-testid="inspector-invitation">
            <p className="flex items-center gap-1.5 text-sm">
              <EnvelopeIcon className="shrink-0 text-ink-secondary" size={14} />
              {organizer ? `${organizer} invited you` : 'You are invited'}
            </p>
            <div className="flex gap-1.5">
              {RSVP_OPTIONS.map((option) => (
                <Button
                  className="flex-1"
                  data-testid={`inspector-rsvp-${option.value}`}
                  key={option.value}
                  onClick={() => void respond(option.value)}
                  variant={option.value === 'accepted' ? 'primary' : 'secondary'}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {readOnly ? (
          <p
            className="rounded-control bg-fill p-2 text-sm text-ink-secondary"
            data-testid="event-read-only"
          >
            This calendar is read-only.
          </p>
        ) : null}
        {error ? (
          <p className="rounded-control bg-fill p-2 text-sm text-danger select-text">{error}</p>
        ) : null}
        {joinUrl ? (
          <Button
            className="w-full"
            onClick={() => window.open(joinUrl, '_blank', 'noopener')}
            variant="primary"
          >
            <VideoIcon size={14} />
            Join meeting
          </Button>
        ) : null}
        {isRecurring ? (
          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 text-sm text-ink-secondary">
              <RepeatIcon size={14} />
              Repeating event
            </p>
            {readOnly ? null : (
              <SegmentedControl
                className="w-full"
                grow
                label="Apply to"
                onChange={setScope}
                options={SCOPE_OPTIONS.map((option) => ({
                  label: option.label,
                  value: option.value,
                }))}
                size="sm"
                value={scope}
              />
            )}
          </div>
        ) : null}
        {location ? (
          <div className="flex flex-col gap-2">
            <p className="flex items-start gap-1.5 text-sm">
              <MapPinIcon className="mt-0.5 shrink-0 text-ink-secondary" size={14} />
              <span className="min-w-0 break-words select-text">{location}</span>
            </p>
            <LocationMap place={place} variant="detail" />
          </div>
        ) : null}
        {attendees.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary uppercase">
              <UsersIcon size={14} />
              Invitees
            </p>
            {canRsvp && !awaiting ? (
              <SegmentedControl
                className="w-full"
                grow
                label="RSVP"
                onChange={(value) => {
                  if (value !== 'needsAction') {
                    void respond(value);
                  }
                }}
                options={RSVP_OPTIONS.map((option) => ({
                  label: option.label,
                  value: option.value as RsvpResponse | 'needsAction',
                }))}
                size="sm"
                value={rsvp ?? 'needsAction'}
              />
            ) : null}
            <ul className="space-y-1.5 text-sm">
              {attendees.map((attendee) => (
                <li className="flex items-center justify-between gap-2" key={attendee.email}>
                  <InviteeName person={attendee} />
                  <span className="shrink-0 text-xs text-ink-secondary">
                    {STATUS_LABEL[attendee.responseStatus]}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {description ? (
          <p className="text-sm whitespace-pre-wrap select-text" data-testid="inspector-notes">
            {description}
          </p>
        ) : null}
      </div>
      {deleteRequest ? (
        <DeleteConfirm
          detail={deleteDetail(event, timeZone)}
          locate={() => locateDelete(asked.from, deleteButton.current)}
          onAnswer={(answer) => {
            answeredScope.current = typeof answer === 'object' ? answer.scope : null;
            moveConfirmation.answer(answer);
          }}
          pointer={asked.pointer}
          request={deleteRequest}
        />
      ) : null}
      <div className="flex items-center gap-2 border-t border-hairline px-4 py-3">
        {readOnly ? null : (
          <Button
            aria-busy={busy}
            data-testid="inspector-delete"
            onClick={() => askDelete('button', null)}
            ref={deleteButton}
            size="sm"
            variant="danger"
          >
            Delete
          </Button>
        )}
        <div className="flex-1" />
        {readOnly ? null : (
          <Button
            data-testid="inspector-convert"
            disabled={convertBlocked}
            onClick={() => onConvert(scope)}
            size="sm"
            title={convertBlocked ? CONVERT_SCOPE_HINT : undefined}
          >
            Convert to task
          </Button>
        )}
        <Button data-testid="inspector-edit" onClick={onEdit} size="sm" variant="primary">
          Edit
        </Button>
      </div>
    </div>
  );
}
