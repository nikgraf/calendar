import { useAction } from '@calendar/app-state';
import { TEXT_ACTION_CLASS } from '../../ui/buttonStyles.ts';
import { ArrowUpIcon } from '../../ui/icons.tsx';
import { useAppUpdateState } from '../../update.ts';

/**
 * "Update ready · Restart", in the sidebar's foot once a new version of
 * the app has downloaded. It installs on the next quit anyway: the line
 * only offers the restart now, and nothing else about updates shows here.
 */
export function UpdateLine() {
  const update = useAppUpdateState();
  const restart = useAction();
  if (update?.kind !== 'ready') {
    return null;
  }
  return (
    <div
      className="flex items-center gap-1.5 pt-2.5 pr-2 pl-4 text-xs text-ink-secondary"
      data-testid="update-line"
      title={`Version ${update.version} installs when the app restarts.`}
    >
      <ArrowUpIcon className="shrink-0 text-primary" size={14} />
      <span className="truncate">Update ready</span>
      <span aria-hidden>·</span>
      <button
        className={TEXT_ACTION_CLASS.primary}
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
