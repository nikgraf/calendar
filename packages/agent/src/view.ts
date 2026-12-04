import type { AgentErrorJson } from './errors.ts';
import type { AgentPolicy } from './policy.ts';
import type { RelayCommand } from './policyEdit.ts';
import type { AgentRequestRecord, RequestStatus, RequestSummary } from './store.ts';

/**
 * What the Settings UI is shown. Types only: the renderer imports this
 * file (and policy.ts) and nothing else of the package.
 */

export interface AgentView {
  readonly createdAt: number;
  readonly id: string;
  readonly lastUsedAt?: number;
  readonly name: string;
  readonly policy: AgentPolicy;
}

/** A request without its raw input: the UI shows the app-written summary only. */
export interface AgentRequestView {
  readonly agentId: string;
  readonly agentName: string;
  readonly createdAt: number;
  readonly decidedAt?: number;
  readonly error?: AgentErrorJson;
  readonly finishedAt?: number;
  readonly id: string;
  readonly status: RequestStatus;
  readonly summary: RequestSummary;
  readonly tool: string;
}

/**
 * The `solunivo` command on PATH: a symlink at `path` to the app's bundled
 * relay wrapper. `notOffered` in a run from source, which has no wrapper.
 */
export type CommandLink =
  | { readonly kind: 'notOffered' }
  /** Nothing at `path`: Install is offered. */
  | { readonly kind: 'absent'; readonly path: string }
  /** A link to this app's wrapper: Remove is offered. */
  | { readonly kind: 'installed'; readonly path: string }
  /** A link to another copy's wrapper (`target`, perhaps gone): Install replaces it, Remove removes it. */
  | { readonly kind: 'otherCopy'; readonly path: string; readonly target: string }
  /** Something that is not Solunivo's: left alone. */
  | { readonly kind: 'taken'; readonly path: string }
  /**
   * The app runs from a randomized read-only mount (App Translocation), so
   * a link to it would break once it quits: it has to be moved first.
   */
  | { readonly kind: 'translocated'; readonly path: string }
  /** `path` could not be read (`reason`), so nothing is offered. */
  | { readonly kind: 'unreadable'; readonly path: string; readonly reason: string };

export interface AgentsState {
  /** Finished requests, newest first. */
  readonly activity: ReadonlyArray<AgentRequestView>;
  readonly agents: ReadonlyArray<AgentView>;
  /** How an agent starts the relay on this Mac (for the copyable config). */
  readonly command: RelayCommand;
  /** The `solunivo` command on PATH. */
  readonly commandLink: CommandLink;
  /** Why the gateway is not listening although agents exist. */
  readonly error?: string;
  readonly listening: boolean;
  /** Writes waiting for the user's answer, oldest first. */
  readonly pending: ReadonlyArray<AgentRequestView>;
  readonly socketPath: string;
}

export const toRequestView = (request: AgentRequestRecord): AgentRequestView => ({
  agentId: request.agentId,
  agentName: request.agentName,
  createdAt: request.createdAt,
  ...(request.decidedAt === undefined ? {} : { decidedAt: request.decidedAt }),
  ...(request.error === undefined ? {} : { error: request.error }),
  ...(request.finishedAt === undefined ? {} : { finishedAt: request.finishedAt }),
  id: request.id,
  status: request.status,
  summary: request.summary,
  tool: request.tool,
});
