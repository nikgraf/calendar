import {
  pendingOpLabel,
  unsyncedLabel,
  useGuardedMutations,
  usePendingOps,
  useRejectedChanges,
  useSyncStatus,
  useTimeZones,
} from '@calendar/app-state';
import {
  describeConflict,
  isParkedOp,
  type PendingOpSummary,
  type RejectedChange,
  rejectedDetailLines,
  rejectionWhy,
} from '@calendar/core';
import { type ReactNode, useState } from 'react';
import { IconButton } from '../../ui/IconButton.tsx';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloudUpIcon,
  SlidersIcon,
} from '../../ui/icons.tsx';
import { ConflictActions } from '../ConflictBanner.tsx';
import { UpdateCard } from './UpdateCard.tsx';
import { Button } from '../../ui/Button.tsx';
import { CONTROL_CLASS } from '../../ui/buttonStyles.ts';
import type { UnsyncedList } from './unsyncedList.ts';
import { firstClick } from '../../ui/firstClick.ts';
import { LossConfirm } from '../../ui/LossConfirm.tsx';

/** One field of a change: what it was (struck through) and what it becomes. */
interface DetailLine {
  readonly after: string | null;
  readonly before: string | null;
  readonly label: string;
}

/**
 * What an expanded row shows: a parked change as "yours" and "Google's"
 * per field (the banner's words), any other as before → after.
 */
const detailLines = (op: PendingOpSummary, timeZone: string): ReadonlyArray<DetailLine> =>
  isParkedOp(op)
    ? describeConflict(op, timeZone).changes.flatMap((change) => [
        { after: change.mine, before: null, label: `${change.label} (yours)` },
        { after: change.theirs, before: null, label: `${change.label} (Google’s)` },
      ])
    : (op.diff ?? []);

/** The lines of one change, stacked: the sidebar is too narrow for columns. */
function ChangeLines({ empty, lines }: { empty: string; lines: ReadonlyArray<DetailLine> }) {
  if (lines.length === 0) {
    return <p className="text-xs text-ink-secondary">{empty}</p>;
  }
  return (
    <dl className="flex flex-col gap-1.5 text-xs">
      {lines.map((line, index) => (
        <div key={`${line.label}-${String(index)}`}>
          <dt className="text-ink-secondary">{line.label}</dt>
          {line.before === null ? null : (
            <dd>
              <del className="break-words text-ink-secondary">{line.before}</del>
            </dd>
          )}
          {line.after === null ? null : (
            <dd>
              <ins className="break-words no-underline">{line.after}</ins>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

/** A row of the list: its chevron, what it is, and a second line under it. */
function ChangeRow({
  children,
  expanded,
  onToggle,
  testId,
}: {
  children: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      aria-expanded={expanded}
      className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left hover:bg-fill"
      data-testid={testId}
      onClick={onToggle}
      type="button"
    >
      {expanded ? (
        <ChevronDownIcon className="shrink-0 text-ink-secondary" size={12} />
      ) : (
        <ChevronRightIcon className="shrink-0 text-ink-secondary" size={12} />
      )}
      <span className="min-w-0 flex-1">{children}</span>
    </button>
  );
}

/**
 * Brings a rejected change that just opened into the list's view: the
 * list is short and these rows are its last, so the toast's Details would
 * open one below the edge. Scrolled as far as its lines and its button
 * need, never past its own first line. By hand: `scrollIntoView` would
 * move the sidebar's other scrolling boxes too. A ref of the opened
 * lines, so it runs once, as they mount.
 */
const revealOpened = (lines: HTMLElement | null): void => {
  const row = lines?.parentElement;
  const list = row?.parentElement;
  if (!row || !list) {
    return;
  }
  const view = list.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const fromTop = box.top - view.top;
  list.scrollTop +=
    fromTop < 0 ? fromTop : Math.max(0, Math.min(box.bottom - view.bottom, fromTop));
};

/**
 * The changes Google turned down for good, under the ones still waiting:
 * each opens to what it would have changed, where the item is now and
 * why. They stay until removed here, a month at most.
 */
function RejectedChanges({
  changes,
  expandedId,
  onToggle,
  timeZone,
}: {
  changes: ReadonlyArray<RejectedChange>;
  expandedId: string | null;
  onToggle: (id: string) => void;
  timeZone: string;
}) {
  const { dismissRejectedChanges } = useGuardedMutations();
  return (
    <>
      <li className="flex items-center justify-between gap-2 border-b border-hairline px-2 py-1 text-xs text-ink-secondary">
        <span>Rejected changes</span>
        {changes.length > 1 ? (
          <Button
            data-testid="rejected-remove-all"
            onClick={() => void dismissRejectedChanges({})}
            size="xs"
          >
            Remove all
          </Button>
        ) : null}
      </li>
      {changes.map((change) => {
        const expanded = expandedId === change.id;
        return (
          <li className="border-b border-hairline last:border-b-0" key={change.id}>
            <ChangeRow
              expanded={expanded}
              onToggle={() => onToggle(change.id)}
              testId={`rejected-change-${change.id}`}
            >
              <span className="block truncate">
                {pendingOpLabel({ ...change, attempts: 0 }).text}
              </span>
              {/* Closed, the row says why; open, the lines below do, in full. */}
              {expanded ? null : (
                <span className="block truncate text-xs text-danger">
                  {rejectionWhy(change.cause)}
                </span>
              )}
            </ChangeRow>
            {expanded ? (
              <div
                className="flex flex-col gap-2 px-3 pb-2 pl-7"
                data-testid="rejected-change-detail"
                ref={revealOpened}
              >
                <ChangeLines
                  empty="No details for this change."
                  lines={rejectedDetailLines(change, timeZone)}
                />
                <div className="flex justify-end">
                  <Button
                    data-testid="rejected-change-remove"
                    // Opening the row can put this button under the pointer.
                    onClick={firstClick(() => void dismissRejectedChanges({ id: change.id }))}
                    size="xs"
                  >
                    Remove from list
                  </Button>
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
    </>
  );
}

/**
 * The sidebar's foot: a new version of the app once one is ready, what
 * sync is up to — importing, all synced, or the changes Google has not
 * acknowledged yet — and the way to Settings. The
 * list's rows expand to what each change does, field by field, with the
 * way to discard it (which puts the item back as it was) or, for a
 * conflict, the choice between the two versions. Under them are the
 * changes Google turned down for good, which the toast for one opens the
 * list on (`list`).
 */
export function SyncFooter({
  list,
  onManageAccounts,
}: {
  /** Whether the list is open and on which row: the window's, since the toast opens it too. */
  list: UnsyncedList;
  onManageAccounts: () => void;
}) {
  const ops = usePendingOps();
  const rejected = useRejectedChanges();
  const importing = useSyncStatus().some((account) => account.importing);
  const { discardPendingOp } = useGuardedMutations();
  const { primary: timeZone } = useTimeZones();
  const { expandedId, open, setExpandedId, setOpen } = list;
  /** A discard that would lose its item for good, waiting for a yes. */
  const [asking, setAsking] = useState<{ readonly opId: string; readonly question: string } | null>(
    null,
  );
  // Never rejects (askingMutation): what it resolves to is a question, or done.
  const discard = (opId: string, confirmSourceLoss?: true) => {
    setAsking(null);
    void discardPendingOp({ confirmSourceLoss, opId }).then((question) => {
      if (question === undefined) {
        // The answer can come late (the drain's lock): another row opened meanwhile stays open.
        setExpandedId((id) => (id === opId ? null : id));
      } else {
        setAsking({ opId, question });
      }
    });
  };

  // What the list holds, or null when there is nothing to open it for.
  const label = unsyncedLabel(ops.length, rejected.length);

  return (
    <div className="flex shrink-0 flex-col border-t border-hairline" data-testid="sync-footer">
      {open && label !== null ? (
        <ul
          className="max-h-80 overflow-y-auto border-b border-hairline text-sm"
          data-testid="unsynced-list"
        >
          {ops.map((op) => {
            const opLabel = pendingOpLabel(op);
            const expanded = expandedId === op.id;
            return (
              <li className="border-b border-hairline last:border-b-0" key={op.id}>
                <ChangeRow
                  expanded={expanded}
                  onToggle={() => {
                    setAsking(null);
                    setExpandedId(expanded ? null : op.id);
                  }}
                  testId={`pending-op-${op.id}`}
                >
                  <span className="block truncate">
                    {opLabel.text}
                    {opLabel.retry ? (
                      <span className="text-xs text-warning"> — {opLabel.retry}</span>
                    ) : null}
                  </span>
                  {opLabel.reason ? (
                    <span
                      className="block truncate text-xs text-ink-secondary"
                      data-testid="pending-op-reason"
                      title={opLabel.reason}
                    >
                      {opLabel.reason}
                    </span>
                  ) : null}
                </ChangeRow>
                {expanded ? (
                  <div
                    className="flex flex-col gap-2 px-3 pb-2 pl-7"
                    data-testid="pending-op-change"
                  >
                    <ChangeLines
                      empty={
                        op.diff === undefined && !isParkedOp(op)
                          ? 'No details for this change.'
                          : 'No visible difference.'
                      }
                      lines={detailLines(op, timeZone)}
                    />
                    {asking?.opId === op.id ? (
                      <LossConfirm
                        confirmLabel="Delete"
                        onCancel={() => setAsking(null)}
                        onConfirm={() => discard(op.id, true)}
                        question={asking.question}
                        size="xs"
                      />
                    ) : (
                      <div className="flex justify-end">
                        {isParkedOp(op) ? (
                          <ConflictActions op={op} size="sm" />
                        ) : (
                          <Button
                            data-testid="pending-op-discard"
                            // Keep mine puts this button where its own was.
                            onClick={firstClick(() => discard(op.id))}
                            size="xs"
                            variant="danger"
                          >
                            Discard change
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
          {rejected.length > 0 ? (
            <RejectedChanges
              changes={rejected}
              expandedId={expandedId}
              onToggle={(id) => {
                setAsking(null);
                setExpandedId((current) => (current === id ? null : id));
              }}
              timeZone={timeZone}
            />
          ) : null}
        </ul>
      ) : null}
      <UpdateCard />
      <div className="flex h-11 items-center justify-between gap-2 pr-2 pl-4">
        {label !== null ? (
          <button
            aria-expanded={open}
            className={`-ml-2 flex h-6 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-warning ${CONTROL_CLASS}`}
            data-testid="unsynced-toggle"
            onClick={() => setOpen((current) => !current)}
            type="button"
          >
            <CloudUpIcon size={14} />
            <span className="truncate">{label}</span>
          </button>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-secondary">
            {importing ? (
              <>
                <CloudUpIcon className="shrink-0" size={14} />
                <span className="truncate">Importing…</span>
              </>
            ) : (
              <>
                <CheckIcon className="shrink-0 text-success" size={14} />
                <span className="truncate">All changes synced</span>
              </>
            )}
          </span>
        )}
        <IconButton label="Manage accounts…" onClick={onManageAccounts} size="sm">
          <SlidersIcon size={15} />
          {/* The name stays in the text too: the e2e suite finds buttons by it. */}
          <span className="sr-only">Manage accounts…</span>
        </IconButton>
      </div>
    </div>
  );
}
