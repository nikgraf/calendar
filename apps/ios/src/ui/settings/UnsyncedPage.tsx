import {
  pendingOpLabel,
  useGuardedMutations,
  usePendingOps,
  useRejectedChanges,
  useTimeZones,
} from '@calendar/app-state';
import {
  describeConflict,
  isParkedOp,
  type PendingOpSummary,
  rejectedDetailLines,
  rejectionWhy,
} from '@calendar/core';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { askConflict } from '../conflictAlert.ts';
import { askLoss } from '../lossAlert.ts';
import { useTheme } from '../theme.ts';
import {
  ActionRow,
  DetailLines,
  type DetailLine,
  Footer,
  Glyph,
  LeadingSymbol,
  Row,
  Section,
  SettingsPage,
} from '../GroupedList.tsx';

/** No snapshot to compare against. */
const NO_DETAILS = 'No details for this change.';
/** A snapshot, but nothing this list can show differs (a field it does not draw). */
const NO_DIFFERENCE = 'No visible difference.';

/**
 * What an expanded row shows: a parked change as "yours" and "Google's"
 * per field (the conflict alert's words), any other as before → after.
 */
const detailLines = (op: PendingOpSummary, timeZone: string): ReadonlyArray<DetailLine> =>
  isParkedOp(op)
    ? describeConflict(op, timeZone).changes.flatMap((change) => [
        { after: change.mine, before: null, label: `${change.label} (yours)` },
        { after: change.theirs, before: null, label: `${change.label} (Google’s)` },
      ])
    : (op.diff ?? []);

/**
 * The changes still waiting for Google, and under them the ones Google
 * turned down for good. Tapping a waiting one opens what it does, field
 * by field, and the way to discard it — which puts the item back as it
 * was — or, for a conflict (Google changed the item too), the choice
 * between the two versions. Tapping a rejected one opens what it would
 * have changed, where the item is now and why; it stays until it is
 * removed here, a month at most. The calendar's unsynced badge opens
 * Settings, where the list is the first row while there is one, and the
 * toast for a rejected change opens this page on it (`rejected`).
 */
export function UnsyncedPage() {
  const { colors } = useTheme();
  const pendingOps = usePendingOps();
  const rejected = useRejectedChanges();
  const guarded = useGuardedMutations();
  const { primary: timeZone } = useTimeZones();
  const { rejected: asked } = useLocalSearchParams<{ rejected?: string }>();
  const [expandedId, setExpandedId] = useState<string | null>(asked ?? null);
  // The toast asked for another change while the page was up: its row opens.
  const [openedFor, setOpenedFor] = useState(asked);
  if (asked !== openedFor) {
    setOpenedFor(asked);
    setExpandedId(asked ?? null);
  }

  return (
    <SettingsPage testID="settings-page-unsynced">
      {pendingOps.length > 0 ? (
        <Section
          footer="These changes are saved on this iPhone and go to Google as soon as it accepts them. Tap one to see what it does and to discard it."
          header="Waiting for Google"
        >
          {pendingOps.flatMap((op) => {
            const label = pendingOpLabel(op);
            const expanded = expandedId === op.id;
            const parked = isParkedOp(op);
            const row = (
              <Row
                accessibilityState={{ expanded }}
                accessory={
                  <Glyph
                    name={expanded ? 'chevron.up' : 'chevron.down'}
                    size={13}
                    tintColor={colors['border-strong']}
                    weight="semibold"
                  />
                }
                key={op.id}
                leading={
                  parked ? (
                    <LeadingSymbol color={colors.warning} name="exclamationmark.triangle.fill" />
                  ) : (
                    <LeadingSymbol color={colors['text-secondary']} name="clock" />
                  )
                }
                onPress={() => setExpandedId(expanded ? null : op.id)}
                subtitle={
                  label.reason
                    ? `${label.retry ?? 'Waiting to sync'}\n${label.reason}`
                    : (label.retry ?? 'Waiting to sync')
                }
                subtitleTone={parked ? 'warning' : 'secondary'}
                testID={`pending-op-${op.id}`}
                title={label.text}
              />
            );
            if (!expanded) {
              return [row];
            }
            return [
              row,
              <DetailLines
                emptyText={op.diff === undefined && !parked ? NO_DETAILS : NO_DIFFERENCE}
                key={`${op.id}-detail`}
                lines={detailLines(op, timeZone)}
                testID={`pending-op-change-${op.id}`}
              />,
              parked ? (
                <ActionRow
                  key={`${op.id}-resolve`}
                  onPress={() => askConflict(op, guarded.resolveConflict, timeZone)}
                  testID={`pending-resolve-${op.id}`}
                  title="Resolve…"
                />
              ) : (
                <ActionRow
                  key={`${op.id}-discard`}
                  onPress={() => {
                    setExpandedId(null);
                    // Never rejects (askingMutation): a question, or done.
                    void guarded.discardPendingOp({ opId: op.id }).then((question) => {
                      if (question !== undefined) {
                        askLoss(question, 'Delete', () => {
                          void guarded.discardPendingOp({ confirmSourceLoss: true, opId: op.id });
                        });
                      }
                    });
                  }}
                  testID={`pending-discard-${op.id}`}
                  title="Discard Change"
                  tone="destructive"
                />
              ),
            ];
          })}
        </Section>
      ) : null}
      {rejected.length > 0 ? (
        <Section
          footer="These changes could not be saved to Google, so they were taken back. Tap one to see what it was and why. They stay here for 30 days, or until you remove them."
          header="Rejected Changes"
        >
          {rejected.flatMap((change) => {
            const expanded = expandedId === change.id;
            const row = (
              <Row
                accessibilityState={{ expanded }}
                accessory={
                  <Glyph
                    name={expanded ? 'chevron.up' : 'chevron.down'}
                    size={13}
                    tintColor={colors['border-strong']}
                    weight="semibold"
                  />
                }
                key={change.id}
                leading={<LeadingSymbol color={colors.danger} name="xmark.circle.fill" />}
                onPress={() => setExpandedId(expanded ? null : change.id)}
                // Closed, the row says why; open, the lines under it do.
                subtitle={expanded ? undefined : rejectionWhy(change.cause)}
                testID={`rejected-change-${change.id}`}
                title={pendingOpLabel({ ...change, attempts: 0 }).text}
              />
            );
            if (!expanded) {
              return [row];
            }
            return [
              row,
              <DetailLines
                emptyText={NO_DETAILS}
                key={`${change.id}-detail`}
                lines={rejectedDetailLines(change, timeZone)}
                testID={`rejected-change-detail-${change.id}`}
              />,
              <ActionRow
                key={`${change.id}-remove`}
                onPress={() => {
                  setExpandedId(null);
                  void guarded.dismissRejectedChanges({ id: change.id });
                }}
                testID={`rejected-remove-${change.id}`}
                title="Remove from List"
              />,
            ];
          })}
          {rejected.length > 1 ? (
            <ActionRow
              onPress={() => {
                setExpandedId(null);
                void guarded.dismissRejectedChanges({});
              }}
              testID="rejected-remove-all"
              title="Remove All"
            />
          ) : null}
        </Section>
      ) : null}
      {pendingOps.length === 0 && rejected.length === 0 ? (
        <Footer testID="unsynced-empty">
          Nothing is waiting — every change has reached Google.
        </Footer>
      ) : null}
    </SettingsPage>
  );
}
