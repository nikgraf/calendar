import type { CommandLink } from '@calendar/agent/view';
import { useAction } from '@calendar/app-state';
import { shortPath } from '../settingsTransfer.ts';
import { TEXT_ACTION_CLASS } from '../ui/buttonStyles.ts';
import { agentsErrorMessage } from './agentActions.ts';

/** The app a wrapper path belongs to: `…/Solunivo.app`. */
const bundleOf = (wrapper: string): string =>
  wrapper.replace(/\/Contents\/Resources\/solunivo-cli$/u, '');

/** What the line says about the command `name`, in each state that is offered. */
const commandText = (link: Exclude<CommandLink, { kind: 'notOffered' }>, name: string): string => {
  switch (link.kind) {
    case 'absent':
      return `Install the ${name} command to call Solunivo from a shell.`;
    case 'installed':
      return `The ${name} command is installed at ${link.path}.`;
    case 'otherCopy':
      return `${link.path} runs another copy of Solunivo (${shortPath(bundleOf(link.target))}).`;
    case 'taken':
      return `${link.path} is another program, so Solunivo does not install its command there.`;
    case 'translocated':
      return `To install the ${name} command, move Solunivo to the Applications folder and open it from there.`;
    case 'unreadable':
      return `Solunivo cannot tell whether its command is installed at ${link.path}: ${link.reason}`;
  }
};

/**
 * Settings › Agents: the `solunivo` command on PATH (`name`, which is
 * `solunivo-beta` for Beta), one quiet line under
 * the gateway's status. Install and Remove may bring up macOS's password
 * dialog (hence the ellipsis); declining it changes nothing and says
 * nothing. A run from source offers nothing (`notOffered`).
 */
export function CommandLinkLine({ link, name }: { link: CommandLink; name: string }) {
  const action = useAction<'cancelled' | 'done'>(agentsErrorMessage);
  if (link.kind === 'notOffered') {
    return null;
  }
  const canInstall = link.kind === 'absent' || link.kind === 'otherCopy';
  const canRemove = link.kind === 'installed' || link.kind === 'otherCopy';
  return (
    <div className="mt-2 text-xs" data-kind={link.kind} data-testid="agents-command">
      <p className="text-ink-secondary">
        <span data-testid="agents-command-text">{commandText(link, name)}</span>
        {canInstall ? (
          <button
            className={`ml-2 ${TEXT_ACTION_CLASS.primary}`}
            data-testid="agents-command-install"
            disabled={action.busy}
            onClick={() => void action.run(() => window.calendarBridge.agentsCommandInstall())}
            type="button"
          >
            {link.kind === 'otherCopy' ? 'Use This Copy…' : 'Install…'}
          </button>
        ) : null}
        {canRemove ? (
          <button
            className={`ml-2 ${TEXT_ACTION_CLASS.danger}`}
            data-testid="agents-command-remove"
            disabled={action.busy}
            onClick={() => void action.run(() => window.calendarBridge.agentsCommandRemove())}
            type="button"
          >
            Remove…
          </button>
        ) : null}
      </p>
      {action.error === null ? null : (
        <p className="mt-1 text-danger" data-testid="agents-command-error" role="alert">
          {action.error}
        </p>
      )}
    </div>
  );
}
