import type { ReactNode, RefObject } from "react";
import { offlineNotice } from "../../utils/supportView";
import { MessageComposer } from "./MessageComposer";
import { SupportTimeline } from "./SupportTimeline";
import { useAttachments, useFileDrop } from "./useAttachments";
import type { ConversationState } from "./useConversation";

/** "Close request", shown while the request can still be closed. */
export function CloseButton({ conversation }: { conversation: ConversationState }) {
  const { thread, closed, confirming, closeButton, askToClose } = conversation;
  if (!thread.status || closed || confirming) return null;
  return (
    <button type="button" className="support-close-request" ref={closeButton} onClick={askToClose}>
      Close request
    </button>
  );
}

/** The question "Close request" asks. The safe answer has the focus; Escape gives it too. */
export function CloseQuestion({ conversation }: { conversation: ConversationState }) {
  const { confirming, closed, busy, keepOpen, closeRequest } = conversation;
  if (!confirming || closed) return null;
  return (
    <div
      className="support-confirm"
      role="group"
      aria-label="Close this request?"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Escape answers this question; it does not close the whole chat.
        event.preventDefault();
        keepOpen();
      }}
    >
      <span>Close this request? You can't reopen it.</span>
      <button
        type="button"
        className="support-primary"
        disabled={busy}
        onClick={() => void closeRequest()}
      >
        Close it
      </button>
      <button type="button" autoFocus onClick={keepOpen}>
        Keep it open
      </button>
    </div>
  );
}

/** The history, what to know about the request now, and the reply box unless it is closed. */
export function ConversationView({
  conversation,
  hours,
  draft,
  setDraft,
  inputRef,
  notice,
  afterClosed,
}: {
  conversation: ConversationState;
  /** The opening hours as customers read them (SUPPORT_HOURS). */
  hours: string;
  draft: string;
  setDraft: (draft: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Said once above the reply box, such as why the view changed. */
  notice?: string | null;
  /** What can be done next once the request is closed. */
  afterClosed: ReactNode;
}) {
  const { thread, mode, loadFailed, busy, error, closed, reply } = conversation;
  const { status } = thread;
  const offline = offlineNotice(thread, hours);
  const attachments = useAttachments(
    // The caller mounts this again for another request.
    "request",
    conversation.files,
    conversation.setFiles,
    conversation.uploading,
  );
  const drop = useFileDrop(attachments.add, thread.status !== null && !closed && !busy);

  return (
    // No box of its own (display: contents): it only hears what is dragged over the chat.
    <div className="support-drop" {...drop.handlers}>
      {thread.loaded ? (
        <SupportTimeline messages={thread.messages} events={thread.events} audience="customer" />
      ) : (
        <p className="support-loading" role="status">
          {loadFailed ? "Can't reach support. Trying again…" : "Loading your request…"}
        </p>
      )}
      <div className="support-notes">
        {notice && <p className="support-card">{notice}</p>}
        {offline && (
          <p className="support-card is-offline" role="status">
            {offline}
          </p>
        )}
        {status === "resolved" && (
          <p className="support-card" role="status">
            Marked as solved. Reply within 7 days to reopen it.
          </p>
        )}
        {mode === "polling" && !closed && (
          <p className="support-polling" role="status">
            Live updates paused. Checking every few seconds.
          </p>
        )}
      </div>
      {closed ? (
        <div className="support-closed">
          <p role="status">This request is closed.</p>
          {error && (
            <p className="support-error" role="alert">
              {error}
            </p>
          )}
          {afterClosed}
        </div>
      ) : (
        <MessageComposer
          value={draft}
          onChange={setDraft}
          onSubmit={() => void reply()}
          busy={busy}
          label="Message to our team"
          placeholder={status === "resolved" ? "Reply to reopen this request…" : "Write a reply…"}
          error={error}
          inputRef={inputRef}
          attachments={attachments}
          dragging={drop.dragging}
        />
      )}
    </div>
  );
}
