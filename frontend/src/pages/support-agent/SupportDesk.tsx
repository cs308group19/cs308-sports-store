import { useEffect, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { CustomerPanel } from "./CustomerPanel";
import { DeskChat } from "./DeskChat";
import { DeskLists } from "./DeskLists";
import { useSupportDesk } from "./useSupportDesk";
import type { Notify } from "../../components/ui/Toast";

/** The time, refreshed often enough for waiting times in minutes. */
function useNow(everyMs: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

const CONNECTION = {
  connecting: "Connecting…",
  live: "Live",
  polling: "Reconnecting · checking every 5 s",
} as const;

/** SCRUM-47, SCRUM-49 and SCRUM-116. The support agent's queue, chats and history. */
export function SupportDesk({ notify }: { notify: Notify }) {
  const desk = useSupportDesk(notify);
  const now = useNow(15_000);

  return (
    <DashboardShell
      eyebrow="Customer care"
      title="Support desk"
      actions={
        !desk.stopped && (
          <div className="desk-state" role="status">
            <span className={`desk-connection is-${desk.mode}`}>{CONNECTION[desk.mode]}</span>
            {desk.queue && (
              <span>{desk.queue.isOpenNow ? "Team hours: open" : "Team hours: closed"}</span>
            )}
          </div>
        )
      }
    >
      {desk.stopped ? (
        <div className="empty" role="alert">
          <h2>The support desk stopped</h2>
          <p>{desk.stopped}</p>
          <Button onClick={desk.retry}>Try again</Button>
        </div>
      ) : (
        <div className={`support-desk${desk.tab === "history" ? " is-history" : ""}`}>
          <DeskLists desk={desk} now={now} />
          <DeskChat desk={desk} />
          <CustomerPanel request={desk.detail} />
        </div>
      )}
    </DashboardShell>
  );
}
