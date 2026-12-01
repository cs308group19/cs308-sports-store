import { ConversationStatus } from '../generated/prisma/enums.js';

/**
 * The statuses of a support request and who may change them. No database and no clock of its own:
 * the caller passes the current row and the time.
 */
export { ConversationStatus };

export type SupportActor = 'customer' | 'guest' | 'agent' | 'system';

export type SupportAction =
  'claim' | 'release' | 'resolve' | 'reopen' | 'close' | 'auto_close';

/** How long after it was solved a reply reopens a request. Then it closes. */
export const REOPEN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** A request the customer is still waiting on. Only one of these at a time can be created. */
export const OPEN_STATUSES = [
  ConversationStatus.waiting,
  ConversationStatus.active,
] as const;

interface Rule {
  from: readonly ConversationStatus[];
  to: ConversationStatus;
  actors: readonly SupportActor[];
  /** Only the agent who has the request. */
  assignedAgentOnly?: boolean;
}

export const TRANSITIONS: Record<SupportAction, Rule> = {
  claim: { from: ['waiting'], to: 'active', actors: ['agent'] },
  release: {
    from: ['active'],
    to: 'waiting',
    actors: ['agent'],
    assignedAgentOnly: true,
  },
  resolve: {
    from: ['active'],
    to: 'resolved',
    actors: ['agent'],
    assignedAgentOnly: true,
  },
  reopen: { from: ['resolved'], to: 'waiting', actors: ['customer', 'guest'] },
  close: {
    from: ['waiting', 'active', 'resolved'],
    to: 'closed',
    actors: ['customer', 'guest'],
  },
  auto_close: { from: ['resolved'], to: 'closed', actors: ['system'] },
};

/** Why a change was refused. */
export type Refusal =
  | 'wrong_status'
  | 'not_allowed'
  | 'not_assigned'
  | 'reopen_expired'
  | 'not_expired';

export type TransitionCheck =
  | { allowed: true; to: ConversationStatus }
  | { allowed: false; refusal: Refusal };

export interface TransitionRequest {
  action: SupportAction;
  from: ConversationStatus;
  actor: SupportActor;
  /** For agents: whether the request is assigned to this agent. */
  isAssignedAgent?: boolean;
  /** When the request was last solved. Needed to reopen and to auto-close. */
  resolvedAt?: Date | null;
  now: Date;
}

/** The latest `resolved_at` that has used up its seven days at `now`. */
export function reopenCutoff(now: Date): Date {
  return new Date(now.getTime() - REOPEN_WINDOW_MS);
}

/** A solved request whose seven days are over. It is closed the next time anyone reads it. */
export function isExpired(
  status: ConversationStatus,
  resolvedAt: Date | null | undefined,
  now: Date,
): boolean {
  return (
    status === ConversationStatus.resolved &&
    resolvedAt != null &&
    resolvedAt.getTime() <= reopenCutoff(now).getTime()
  );
}

/** When an expired request counts as closed: the end of its seven days, however late it is read. */
export function autoCloseTime(resolvedAt: Date): Date {
  return new Date(resolvedAt.getTime() + REOPEN_WINDOW_MS);
}

/**
 * Whether this actor may do this to a request in this status, and where it ends up. A new request
 * always starts as `waiting`; everything after that goes through here.
 */
export function checkTransition(request: TransitionRequest): TransitionCheck {
  const { action, from, actor, now } = request;
  const rule = TRANSITIONS[action];
  const refuse = (refusal: Refusal): TransitionCheck => ({
    allowed: false,
    refusal,
  });

  if (!rule.actors.includes(actor)) return refuse('not_allowed');
  if (!rule.from.includes(from)) return refuse('wrong_status');
  if (rule.assignedAgentOnly && request.isAssignedAgent !== true) {
    return refuse('not_assigned');
  }
  if (action === 'reopen') {
    // Without a solving time there is no window to be inside of.
    if (
      request.resolvedAt == null ||
      isExpired(from, request.resolvedAt, now)
    ) {
      return refuse('reopen_expired');
    }
  }
  if (action === 'auto_close' && !isExpired(from, request.resolvedAt, now)) {
    return refuse('not_expired');
  }
  return { allowed: true, to: rule.to };
}
