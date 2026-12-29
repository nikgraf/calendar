import { RSVP_OPTIONS, useAnswerInvitation, useInvitations } from '@calendar/app-state';
import {
  answersInApp,
  type Invitation,
  invitationKey,
  invitationWhen,
  overlapLine,
} from '@calendar/core';
import { Button } from '../../ui/Button.tsx';
import { firstClick } from '../../ui/firstClick.ts';
import { EnvelopeIcon } from '../../ui/icons.tsx';

/**
 * The rail's invitations still awaiting a reply, soonest first: who sent
 * each, when it is and what it collides with, with Accept, Maybe and
 * Decline beside it (an Apple calendar's: "Answer in Calendar", which
 * opens it in Calendar.app). A click on one shows its day in the grid with it in
 * the inspector, so the rest of the day can be checked before answering.
 * An answered one leaves the list, and the next comes up under the
 * pointer: a double click answers one. Nothing is drawn while none waits.
 */
export function InvitationsSection({
  onShow,
  timeZone,
}: {
  onShow: (invitation: Invitation) => void;
  timeZone: string;
}) {
  const invitations = useInvitations(timeZone);
  const { answer, busy, error } = useAnswerInvitation();
  if (invitations.length === 0) {
    return null;
  }
  return (
    <section className="px-3 pt-3" data-testid="invitations">
      <h3 className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-ink-secondary uppercase">
        Invitations
      </h3>
      {/* Its own scroller past a few: the rail is as tall as the window,
          and the task inbox below must keep its room. */}
      <ul className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">
        {invitations.map((invitation) => {
          const key = invitationKey(invitation);
          const overlap = overlapLine(invitation.overlaps);
          return (
            <li className="rounded-event bg-fill p-2.5" data-invitation={key} key={key}>
              <button
                className="w-full rounded-control text-left"
                data-testid="invitation-show"
                onClick={() => onShow(invitation)}
                title="Show the day"
                type="button"
              >
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <EnvelopeIcon className="shrink-0 text-ink-secondary" size={13} />
                  <span className="truncate">{invitation.event.title}</span>
                </p>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {[invitation.organizer, invitationWhen(invitation.event, timeZone)]
                    .filter((part) => part !== undefined)
                    .join(' · ')}
                  {invitation.repeats ? ' · Repeats' : ''}
                </p>
                {overlap ? <p className="text-xs text-ink-secondary">{overlap}</p> : null}
              </button>
              {answersInApp(invitation.event) ? (
                <div className="mt-2 flex gap-1.5">
                  {RSVP_OPTIONS.map((option) => (
                    <Button
                      className="flex-1"
                      data-testid={`invitation-${option.value}`}
                      disabled={busy}
                      key={option.value}
                      onClick={firstClick(() => void answer(invitation, option.value))}
                      size="sm"
                      variant={option.value === 'accepted' ? 'primary' : 'secondary'}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
              ) : (
                // An Apple calendar's: EventKit cannot write the reply, so
                // Calendar answers it (opened at this event).
                <Button
                  className="mt-2 w-full"
                  data-testid="invitation-open-calendar"
                  onClick={firstClick(
                    () =>
                      void window.calendarBridge.appleCalendarOpen(
                        invitation.answerEventId,
                        invitation.event.originalStartUtc,
                      ),
                  )}
                  size="sm"
                >
                  Answer in Calendar
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p className="mt-2 px-2 text-xs text-danger" role="status">
          {error}
        </p>
      ) : null}
    </section>
  );
}
