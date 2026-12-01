import { useEffect, useRef } from "react";
import { MessageComposer } from "../../components/support/MessageComposer";
import { StatusChip } from "../../components/support/StatusChip";
import { SupportTimeline } from "../../components/support/SupportTimeline";
import { useAttachments, useFileDrop } from "../../components/support/useAttachments";
import { Button } from "../../components/ui/Button";
import type { AgentConversation } from "../../services/supportApi";
import { replyState } from "../../utils/supportDesk";
import { cleanMessage, queueLabel } from "../../utils/supportView";
import type { SupportDeskState } from "./useSupportDesk";

function ChatHead({ desk, request }: { desk: SupportDeskState; request: AgentConversation }) {
  const { id, status } = request.conversation;
  const mine = status === "active" && request.isMine;
  const working = desk.busy?.id === String(id) ? desk.busy.action : null;
  const line = [
    `Request #${id}`,
    queueLabel(request.queuePosition),
    request.lastHandledBy && `last handled by ${request.lastHandledBy}`,
    status !== "waiting" &&
      request.assignedAgent &&
      (request.isMine ? "yours" : request.assignedAgent.name),
  ].filter(Boolean);

  return (
    <div className="desk-chat-head">
      <div>
        <h2>
          {request.customer.name} <StatusChip status={status} />
        </h2>
        <small>{line.join(" · ")}</small>
      </div>
      <div className="desk-actions">
        {status === "waiting" && (
          <Button disabled={desk.busy !== null} onClick={() => void desk.claim(id)}>
            {working === "claim" ? "Claiming…" : "Claim"}
          </Button>
        )}
        {mine && (
          <>
            <Button
              variant="outline"
              disabled={desk.busy !== null}
              onClick={() => void desk.release(id)}
            >
              {working === "release" ? "Releasing…" : "Release"}
            </Button>
            <Button
              variant="dark"
              disabled={desk.busy !== null}
              onClick={() => void desk.resolve(id)}
            >
              {working === "resolve" ? "Resolving…" : "Resolve"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** SCRUM-49. The open request: its history, live, and the reply box for its agent. */
export function DeskChat({ desk }: { desk: SupportDeskState }) {
  const section = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = desk.detail;
  const reply = request ? replyState(request) : null;
  const canReply = reply?.canReply ?? false;
  const requestId = request?.conversation.id;
  const attachments = useAttachments(String(requestId), desk.files, desk.setFiles, desk.uploading);
  const drop = useFileDrop(attachments.add, canReply && desk.busy === null);

  useEffect(() => {
    if (canReply) input.current?.focus({ preventScroll: true });
  }, [canReply, requestId]);

  // A button that was used may be gone now: keep the keyboard in the chat.
  useEffect(() => {
    if (!canReply && request && document.activeElement === document.body) {
      section.current?.focus({ preventScroll: true });
    }
  }, [canReply, request?.conversation.status]);

  return (
    <section className="desk-chat" ref={section} tabIndex={-1} aria-label="Chat" {...drop.handlers}>
      {!request || !reply ? (
        <p className="desk-empty" role="status">
          {desk.selectedId === null
            ? "Select a request to read it."
            : (desk.detailError ?? "Loading the request…")}
        </p>
      ) : (
        <>
          <ChatHead desk={desk} request={request} />
          <SupportTimeline
            // A new region for another request, so its history is not read out as news.
            key={String(request.conversation.id)}
            messages={request.messages}
            events={request.events}
            audience="agent"
          />
          {reply.canReply ? (
            <MessageComposer
              value={desk.draft}
              onChange={desk.setDraft}
              onSubmit={() => void desk.send(request.conversation.id, cleanMessage(desk.draft))}
              busy={desk.busy?.action === "send"}
              label="Reply to the customer"
              placeholder="Type a reply…"
              error={desk.detailError}
              inputRef={input}
              attachments={attachments}
              dragging={drop.dragging}
            />
          ) : (
            <div className="desk-hint">
              {desk.detailError && (
                <p className="support-error" role="alert">
                  {desk.detailError}
                </p>
              )}
              <p role="status">{reply.hint}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Name and email only. Cart, orders and wishlist come with SCRUM-50. */
export function CustomerPanel({ request }: { request: AgentConversation | null }) {
  if (!request) {
    return (
      <aside className="desk-customer" aria-label="Customer">
        <p className="desk-empty">No request selected.</p>
      </aside>
    );
  }
  const { customer } = request;
  const guest = customer.type === "guest";
  return (
    <aside className="desk-customer" aria-label="Customer">
      <span className="avatar" aria-hidden="true">
        {guest ? "G" : customer.name.charAt(0).toUpperCase()}
      </span>
      <span className="desk-customer-kind">{guest ? "Guest" : "Customer"}</span>
      <h3>{customer.name}</h3>
      {customer.email ? <p>{customer.email}</p> : <p>No email given</p>}
      <small>Full customer details come with SCRUM-50.</small>
    </aside>
  );
}
