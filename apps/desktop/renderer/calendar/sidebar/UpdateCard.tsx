import { useAction } from '@calendar/app-state';
import { useAppUpdateState } from '../../update.ts';

/**
 * "Update ready", a card in the sidebar's foot once a new version of the
 * app has downloaded, with a filled Restart: a card like Getting started,
 * so it reads apart from the sync line under it. It installs on the next
 * quit anyway: the card only offers the restart now, and nothing else
 * about updates shows here.
 */
export function UpdateCard() {
  const update = useAppUpdateState();
  const restart = useAction();
  if (update?.kind !== 'ready') {
    return null;
  }
  return (
    <div
      className="mx-2 mt-2 flex items-center gap-2 rounded-control border border-hairline bg-surface py-2 pr-2 pl-2.5"
      data-testid="update-card"
      title={`Version ${update.version} installs when the app restarts.`}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">Update ready</p>
        <p className="truncate text-[11px] text-ink-secondary">Version {update.version}</p>
      </div>
      <button
        className="shrink-0 rounded-full bg-primary px-3 py-1 text-xs font-medium text-on-primary not-disabled:hover:bg-primary-hover disabled:opacity-50"
        data-testid="update-restart"
        disabled={restart.busy}
        onClick={() => void restart.run(() => window.calendarBridge.updateRestart())}
        type="button"
      >
        Restart
      </button>
    </div>
  );
}
