import type { EventRecord, Invitation, TaskRecord } from '@calendar/core';
import type { ColorLookup } from '../colors.ts';
import type { useEventDrag } from '../useEventDrag.ts';
import { InvitationsSection } from './InvitationsSection.tsx';
import { TaskInbox } from './TaskInbox.tsx';
import { UpNextCard } from './UpNextCard.tsx';

/**
 * Today, the column beside the side panel: what is next, the invitations
 * awaiting a reply, and the tasks that want today.
 */
export function TodayRail({
  colorOf,
  drag,
  onEditTask,
  onOpenEvent,
  onShowInvitation,
  timeZone,
}: {
  colorOf: ColorLookup;
  drag: ReturnType<typeof useEventDrag>;
  onEditTask: (task: TaskRecord) => void;
  onOpenEvent: (event: EventRecord) => void;
  onShowInvitation: (invitation: Invitation) => void;
  timeZone: string;
}) {
  return (
    <>
      <UpNextCard colorOf={colorOf} onOpen={onOpenEvent} timeZone={timeZone} />
      <InvitationsSection onShow={onShowInvitation} timeZone={timeZone} />
      <TaskInbox drag={drag} onEdit={onEditTask} timeZone={timeZone} />
    </>
  );
}
