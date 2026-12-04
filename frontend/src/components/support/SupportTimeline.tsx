import { useEffect, useRef } from "react";
import type { SupportEvent, SupportMessage } from "../../services/supportApi";
import { type Audience, clockTime, eventLine, timeline } from "../../utils/supportView";
import { MessageAttachments } from "./MessageAttachments";

/** What Rally and the visitor said before a person was asked for. */
function Transcript({ message, audience }: { message: SupportMessage; audience: Audience }) {
  const agent = audience === "agent";
  return (
    <details className="support-context" open={agent}>
      <summary>
        {agent ? "Before this request, with Rally" : "Your chat with Rally was shared"}
      </summary>
      {agent && <small>Sent by the customer's browser, so it is not verified.</small>}
      <p>{message.body}</p>
    </details>
  );
}

function Bubble({ message, audience }: { message: SupportMessage; audience: Audience }) {
  const fromAgent = message.senderType === "agent";
  const mine = audience === "agent" ? fromAgent : !fromAgent;
  const name = message.senderName ?? (fromAgent ? "Support" : "Customer");
  return (
    <div className={`support-row${mine ? " is-mine" : ""}`}>
      <div className={`support-bubble ${fromAgent ? "from-agent" : "from-visitor"}`}>
        {mine ? (
          <span className="sr-only">You: </span>
        ) : (
          <b className="support-sender">
            {name}
            {fromAgent && audience === "customer" ? " · Support" : ""}
            <span className="sr-only">: </span>
          </b>
        )}
        <span className="support-text">{message.body}</span>
        <MessageAttachments files={message.attachments} audience={audience} />
        <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
      </div>
    </div>
  );
}

/**
 * SCRUM-47 and SCRUM-49. A request's messages and history lines, oldest first, as plain text.
 * New ones are read out by screen readers (role="log").
 */
export function SupportTimeline({
  messages,
  events,
  audience,
  className = "",
}: {
  messages: SupportMessage[];
  events: SupportEvent[];
  audience: Audience;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const items = timeline(messages, events);
  const newest = items.at(-1)?.key;

  // Follow the conversation: show the newest line, from its start when it is a tall one.
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    const end = box.scrollHeight - box.clientHeight;
    const last = box.lastElementChild as HTMLElement | null;
    box.scrollTop = last ? Math.min(end, last.offsetTop - 12) : end;
  }, [newest]);

  return (
    <div
      className={`support-timeline ${className}`}
      ref={list}
      role="log"
      aria-live="polite"
      aria-label="Conversation"
      tabIndex={0}
    >
      {items.map((item) => {
        if (item.kind === "event") {
          return (
            <p className="support-line" key={item.key}>
              {eventLine(item.event, audience)} · {clockTime(item.event.createdAt)}
            </p>
          );
        }
        return item.message.senderType === "context" ? (
          <Transcript key={item.key} message={item.message} audience={audience} />
        ) : (
          <Bubble key={item.key} message={item.message} audience={audience} />
        );
      })}
    </div>
  );
}
