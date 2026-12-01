/** SCRUM-47. The words and order of the support screens. No React, no browser. */
import type { SupportEvent, SupportMessage, SupportStatus } from "../services/supportApi";

/** The backend's limits (backend/src/support/support.dto.ts). */
export const MAX_SUPPORT_MESSAGE = 2000;
export const MAX_GUEST_NAME = 120;
export const MAX_GUEST_EMAIL = 254;

export const STATUS_LABELS: Record<SupportStatus, string> = {
  waiting: "Waiting",
  active: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

/** The chip colours are in global.css; the label is always shown, so colour is never alone. */
export const statusChipClass = (status: SupportStatus) => `support-chip is-${status}`;

export function queueLabel(position: number | null): string | null {
  return position === null || position < 1 ? null : `#${position} in queue`;
}

/** The line under the panel's title. */
export function presenceLine(standing: {
  status: SupportStatus | null;
  queuePosition: number | null;
  agentName: string | null;
  lastHandledBy: string | null;
}): string {
  const { status, agentName, lastHandledBy } = standing;
  if (status === "waiting") {
    const queue = queueLabel(standing.queuePosition) ?? "In the queue";
    return lastHandledBy ? `${queue} · last handled by ${lastHandledBy}` : queue;
  }
  if (status === "active") return `${agentName ?? "An agent"} is here`;
  if (status === "resolved") return agentName ? `Solved by ${agentName}` : "Solved";
  if (status === "closed") return "This request is closed";
  return "Connecting…";
}

/** Shown while a request waits and the team is closed. */
export function offlineQueuedNotice(hours: string): string {
  return `We're offline right now (${hours}). Your message is in the queue and an agent will reply here. You can close this and come back any time.`;
}

/** The same news before anything has been sent. */
export function offlineDraftNotice(hours: string): string {
  return `We're offline right now (${hours}). Send your message and it will wait in the queue until an agent can reply.`;
}

export function offlineNotice(
  standing: { status: SupportStatus | null; isOpenNow: boolean | null },
  hours: string,
): string | null {
  return standing.status === "waiting" && standing.isOpenNow === false
    ? offlineQueuedNotice(hours)
    : null;
}

export type Audience = "customer" | "agent";

/** The backend's note for a guest request that moved to an account (SCRUM-116). */
export const LINKED_NOTE = "Linked to your account";

/** One line of the history, without its time. */
export function eventLine(event: SupportEvent, audience: Audience): string {
  // Changes that are not a new status are written as notes, worded for the customer.
  if (event.note) {
    return audience === "agent" && event.note === LINKED_NOTE
      ? "Linked to the customer's account"
      : event.note;
  }
  const mine = audience === "customer";
  const agent = event.actorName ?? "An agent";
  const requester = mine ? "you" : (event.actorName ?? "the customer");
  const { fromStatus, toStatus } = event;

  if (toStatus === "closed") {
    return event.actorType === "system"
      ? "Closed automatically after 7 days"
      : `Closed by ${requester}`;
  }
  if (toStatus === "resolved") return `Resolved by ${agent}`;
  if (toStatus === "active") return `${agent} claimed this`;
  if (fromStatus === null) {
    return mine ? "You asked for a person" : `${event.actorName ?? "Someone"} asked for a person`;
  }
  if (fromStatus === "active") return `${agent} put this back in the queue`;
  return `Reopened by ${requester}`;
}

/** "14:02", with the day in front when it is not today. */
export function clockTime(iso: string, now: Date = new Date(), timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone });
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(date);
  const sameDay =
    day.format(date) === day.format(now) &&
    Math.abs(now.getTime() - date.getTime()) < 48 * 60 * 60 * 1000;
  return sameDay ? time : `${day.format(date)}, ${time}`;
}

/** How long a request has been waiting. */
export function waitingLabel(since: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(since).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

export type TimelineItem =
  | { kind: "event"; key: string; event: SupportEvent }
  | { kind: "message"; key: string; message: SupportMessage };

/**
 * Messages and history in the order they happened. A change and the message that caused it carry
 * the same time; the change comes first. Both lists must already be in id order.
 */
export function timeline(
  messages: readonly SupportMessage[],
  events: readonly SupportEvent[],
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...events.map((event): TimelineItem => ({ kind: "event", key: `e${event.id}`, event })),
    ...messages.map((message): TimelineItem => ({
      kind: "message",
      key: `m${message.id}`,
      message,
    })),
  ];
  const time = (item: TimelineItem) =>
    new Date(item.kind === "event" ? item.event.createdAt : item.message.createdAt).getTime();
  // The sort is stable, so equal times keep events first and each list in its own order.
  return items.sort((a, b) => time(a) - time(b));
}

export interface GuestDetails {
  name: string;
  email: string;
}

export type GuestErrors = Partial<Record<keyof GuestDetails, string>>;

/** The same checks as the backend, worded for the person typing. */
export function checkGuestDetails(input: GuestDetails): {
  details: GuestDetails;
  errors: GuestErrors;
} {
  const details = { name: input.name.trim(), email: input.email.trim().toLowerCase() };
  const errors: GuestErrors = {};
  if (!details.name) errors.name = "Enter your name.";
  else if (details.name.length > MAX_GUEST_NAME) {
    errors.name = `Use at most ${MAX_GUEST_NAME} characters.`;
  } else if (/\p{Cc}/u.test(details.name)) errors.name = "Use ordinary characters only.";
  if (!details.email) errors.email = "Enter your email address.";
  else if (
    details.email.length > MAX_GUEST_EMAIL ||
    !/^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()".]{2,}$/.test(details.email)
  ) {
    errors.email = "Enter a valid email address, like name@example.com.";
  }
  return { details, errors };
}

/** Text as the backend will accept it: no null bytes, trimmed, at most 2000 characters. */
export function cleanMessage(text: string): string {
  return text.split("\u0000").join("").trim().slice(0, MAX_SUPPORT_MESSAGE).trim();
}
