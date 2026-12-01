/** SCRUM-116. A visitor's own list of requests: order, badge and dates. No React, no browser. */
import type { SupportConversation } from "../services/supportApi";
import { clockTime } from "./supportView";

export const PROFILE_CARD_SIZE = 3;

/** Newest first, by when the request was made. */
export function newestFirst(conversations: readonly SupportConversation[]): SupportConversation[] {
  const made = (row: SupportConversation) => new Date(row.createdAt).getTime();
  return [...conversations].sort((a, b) => made(b) - made(a) || Number(b.id) - Number(a.id));
}

/** The ones for the profile page. */
export function latest(conversations: readonly SupportConversation[]): SupportConversation[] {
  return newestFirst(conversations).slice(0, PROFILE_CARD_SIZE);
}

/** The badge counts what is still going on: Waiting and In progress. */
export function openCount(conversations: readonly Pick<SupportConversation, "status">[]): number {
  return conversations.filter(({ status }) => status === "waiting" || status === "active").length;
}

/** What the badge shows, or null for no badge. */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

/** The newest thing that happened to a request: a message, solving or closing. */
export function lastUpdate(row: SupportConversation): string {
  return [row.createdAt, row.lastMessageAt, row.resolvedAt, row.closedAt]
    .filter((time): time is string => time !== null)
    .reduce((newest, time) => (new Date(time) > new Date(newest) ? time : newest));
}

/** "1 Dec 2026". */
export function requestDate(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone,
      }).format(date);
}

/** "Updated 14:02" today, "Updated 30 Nov, 14:02" before that. */
export function updatedLabel(row: SupportConversation, now: Date, timeZone?: string): string {
  return `Updated ${clockTime(lastUpdate(row), now, timeZone)}`;
}
