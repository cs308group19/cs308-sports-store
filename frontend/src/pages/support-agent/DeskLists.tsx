import { type KeyboardEvent, useRef } from "react";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { clockTime, waitingLabel } from "../../utils/supportView";
import { DeskHistory } from "./DeskHistory";
import type { DeskTab, SupportDeskState } from "./useSupportDesk";
import { useSupportHistory } from "./useSupportHistory";

const TABS: { key: DeskTab; label: string }[] = [
  { key: "queue", label: "Queue" },
  { key: "mine", label: "My chats" },
  { key: "history", label: "History" },
];

function Waiting({ desk, now }: { desk: SupportDeskState; now: Date }) {
  const waiting = desk.queue!.waiting;
  if (waiting.length === 0) return <p className="desk-empty">No one is waiting.</p>;
  return (
    <ul className="desk-list" aria-label="Waiting requests, longest wait first">
      {waiting.map((entry) => {
        const id = String(entry.id);
        const claiming = desk.busy?.action === "claim" && desk.busy.id === id;
        return (
          <li key={id} className={desk.selectedId === id ? "is-selected" : undefined}>
            <button
              type="button"
              className="desk-item"
              aria-current={desk.selectedId === id ? "true" : undefined}
              onClick={() => desk.select(id)}
            >
              <span className="desk-item-top">
                <b>{entry.customerName}</b>
                {entry.isReopened && <span className="desk-tag">Reopened</span>}
              </span>
              <span className="desk-preview">{entry.preview}</span>
              <span className="desk-meta">
                Waiting: {waitingLabel(entry.waitingSince, now)}
                {entry.lastHandledBy && ` · last handled by ${entry.lastHandledBy}`}
              </span>
            </button>
            <Button
              className="desk-claim"
              disabled={desk.busy !== null}
              aria-label={`Claim the request from ${entry.customerName}`}
              onClick={() => void desk.claim(id)}
            >
              {claiming ? "Claiming…" : "Claim"}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function Mine({ desk, now }: { desk: SupportDeskState; now: Date }) {
  const mine = desk.queue!.mine;
  if (mine.length === 0) {
    return <p className="desk-empty">You have no chats. Claim one from the queue.</p>;
  }
  return (
    <ul className="desk-list" aria-label="My chats">
      {mine.map((entry) => {
        const id = String(entry.id);
        return (
          <li key={id} className={desk.selectedId === id ? "is-selected" : undefined}>
            <button
              type="button"
              className="desk-item"
              aria-current={desk.selectedId === id ? "true" : undefined}
              onClick={() => desk.select(id)}
            >
              <span className="desk-item-top">
                <b>{entry.customerName}</b>
                {desk.unread.has(id) && (
                  <span className="desk-badge">
                    New<span className="sr-only"> message</span>
                  </span>
                )}
              </span>
              <span className="desk-preview">{entry.preview}</span>
              <span className="desk-meta">Last message {clockTime(entry.lastMessageAt, now)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The three lists, as tabs. Left and right arrows move between them. */
export function DeskLists({ desk, now }: { desk: SupportDeskState; now: Date }) {
  const history = useSupportHistory(desk.tab === "history", desk.changes);
  const buttons = useRef<Partial<Record<DeskTab, HTMLButtonElement | null>>>({});
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : TABS.length - 1;
    const index = TABS.findIndex(({ key }) => key === desk.tab);
    const next = TABS[(index + step) % TABS.length].key;
    desk.setTab(next);
    buttons.current[next]?.focus();
  };
  const counts: Partial<Record<DeskTab, number>> = {
    queue: desk.queue?.waiting.length ?? 0,
    mine: desk.queue?.mine.length ?? 0,
  };

  return (
    <aside className="desk-side">
      <div className="desk-tabs" role="tablist" aria-label="Support requests">
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`desk-tab-${key}`}
            aria-controls="desk-tabpanel"
            aria-selected={desk.tab === key}
            tabIndex={desk.tab === key ? 0 : -1}
            ref={(element) => {
              buttons.current[key] = element;
            }}
            onClick={() => desk.setTab(key)}
            onKeyDown={onKeyDown}
          >
            {label}
            {counts[key] !== undefined && ` (${counts[key]})`}
            {key === "mine" && desk.unread.size > 0 && (
              <span className="desk-badge">
                {desk.unread.size}
                <span className="sr-only"> with new messages</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <div
        className="desk-tabpanel"
        role="tabpanel"
        id="desk-tabpanel"
        aria-labelledby={`desk-tab-${desk.tab}`}
      >
        {desk.tab === "history" ? (
          <DeskHistory desk={desk} history={history} />
        ) : !desk.queue ? (
          desk.queueFailed ? (
            <p className="desk-empty" role="status">
              The queue could not be loaded. Trying again…
            </p>
          ) : (
            <div className="table-skeleton">
              <span className="sr-only" role="status">
                Loading the queue
              </span>
              {[0, 1, 2].map((row) => (
                <Skeleton key={row} style={{ height: 64 }} />
              ))}
            </div>
          )
        ) : desk.tab === "queue" ? (
          <Waiting desk={desk} now={now} />
        ) : (
          <Mine desk={desk} now={now} />
        )}
      </div>
    </aside>
  );
}
