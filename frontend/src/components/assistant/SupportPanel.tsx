import { type Dispatch, type RefObject, useEffect, useRef, useState } from "react";
import { type RallyTurn, startConversation, SupportError } from "../../services/supportApi";
import {
  cleanMessage,
  offlineDraftNotice,
  offlineNotice,
  presenceLine,
} from "../../utils/supportView";
import { MessageComposer } from "../support/MessageComposer";
import { StatusChip } from "../support/StatusChip";
import { SupportTimeline } from "../support/SupportTimeline";
import { GuestDetailsForm } from "./GuestDetailsForm";
import { HeaderMark } from "./RallyMarks";
import type { Handoff, HandoffEvent } from "./supportHandoff";
import { useSupportThread } from "./useSupportThread";

const OTHER_OPEN_NOTICE = "You already have an open request. Continue here.";

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

interface Shared {
  handoff: Handoff;
  dispatch: Dispatch<HandoffEvent>;
  /** The opening hours as customers read them (SUPPORT_HOURS). */
  hours: string;
  /** Text typed but not sent. Kept while the views change. */
  draft: string;
  setDraft: (draft: string) => void;
  /** False on phones, where focusing a field would cover the panel with the keyboard. */
  focusFields: boolean;
  /** Focused when a view has no field to focus, so the keyboard stays in the dialog. */
  panel: RefObject<HTMLDivElement | null>;
}

function Header({
  line,
  here = false,
  close,
}: {
  line: string;
  /** An agent has the request right now. */
  here?: boolean;
  close: () => void;
}) {
  return (
    <div className="rally-head">
      <HeaderMark />
      <div className="rally-title">
        <span>
          RALLY<em> · Support</em>
        </span>
        <small className={here ? undefined : "is-quiet"} role="status">
          {line}
        </small>
      </div>
      <button type="button" className="rally-close" aria-label="Close chat" onClick={close}>
        ×
      </button>
    </div>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="support-back" onClick={onBack}>
      ← Back to Rally
    </button>
  );
}

/** Writing the first message of a new request. */
function Compose({
  handoff,
  dispatch,
  hours,
  draft,
  setDraft,
  focusFields,
  panel,
  isOpenNow,
  transcript,
  close,
  onUnsent,
}: Shared & {
  isOpenNow: boolean | null;
  transcript: RallyTurn[];
  close: () => void;
  /** The request exists, but the message could not be added to it. */
  onUnsent: (reason: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const { guest } = handoff;

  useEffect(() => {
    (focusFields ? input.current : panel.current)?.focus({ preventScroll: true });
  }, []);

  const send = async () => {
    const message = cleanMessage(draft);
    if (!message) return;
    setBusy(true);
    setError(null);
    try {
      const started = await startConversation({
        message,
        ...(handoff.owner === null && guest ? guest : {}),
        ...(transcript.length ? { rallyTranscript: transcript } : {}),
      });
      if (started.unsent) onUnsent(started.unsent.message);
      else setDraft("");
      dispatch({ type: "started", id: started.id, alreadyOpen: started.alreadyOpen });
    } catch (failure) {
      setError(wordsFor(failure));
      setBusy(false);
    }
  };

  return (
    <>
      <Header line="A person from our team" close={close} />
      <div className="support-toolbar">
        <BackLink onBack={() => dispatch({ type: "back", finished: false })} />
      </div>
      <div className="support-body">
        <p className="support-intro">
          Tell us what you need help with.
          {transcript.length > 0 && " The end of your chat with Rally is sent along."}
        </p>
        {guest && handoff.owner === null && (
          <p className="support-sending-as">
            Sending as {guest.name} ({guest.email}){" "}
            <button type="button" onClick={() => dispatch({ type: "editDetails" })}>
              Change
            </button>
          </p>
        )}
        {isOpenNow === false && (
          <p className="support-card is-offline">{offlineDraftNotice(hours)}</p>
        )}
      </div>
      <MessageComposer
        value={draft}
        onChange={setDraft}
        onSubmit={() => void send()}
        busy={busy}
        label="Message to our team"
        placeholder="Write your message…"
        error={error}
        inputRef={input}
      />
    </>
  );
}

/** A request that exists: its history, the live status and what can be done with it. */
function Conversation({
  handoff,
  dispatch,
  hours,
  draft,
  setDraft,
  focusFields,
  panel,
  close,
  unsentReason,
}: Shared & { close: () => void; unsentReason: string | null }) {
  const id = handoff.requestId!;
  const {
    thread,
    mode,
    loadFailed,
    send,
    close: closeRequest,
    reload,
  } = useSupportThread(id, () => dispatch({ type: "gone" }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(unsentReason);
  const [confirming, setConfirming] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { status } = thread;
  const closed = status === "closed";
  const offline = offlineNotice(thread, hours);

  useEffect(() => {
    (focusFields ? input.current : panel.current)?.focus({ preventScroll: true });
  }, []);

  // The composer and "Close request" go away once closed: keep the focus in the chat.
  useEffect(() => {
    if (closed && document.activeElement === document.body) {
      panel.current?.focus({ preventScroll: true });
    }
  }, [closed]);

  /** Runs one action and explains its failure. */
  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (failure instanceof SupportError && failure.openConversationId !== undefined) {
        dispatch({ type: "switch", id: failure.openConversationId, notice: OTHER_OPEN_NOTICE });
        return;
      }
      if (failure instanceof SupportError && failure.kind === "not-found") {
        dispatch({ type: "gone" });
        return;
      }
      setError(wordsFor(failure));
      // Refused because it changed: show how it stands now.
      reload();
    } finally {
      setBusy(false);
    }
  };

  const reply = () =>
    attempt(async () => {
      const message = cleanMessage(draft);
      await send(message);
      setDraft("");
    });

  const cancelClose = () => {
    setConfirming(false);
    // After React has put the button back.
    setTimeout(() => closeButton.current?.focus(), 0);
  };

  return (
    <>
      <Header line={presenceLine(thread)} here={status === "active"} close={close} />
      <div className="support-toolbar">
        <BackLink onBack={() => dispatch({ type: "back", finished: closed })} />
        {status && <StatusChip status={status} />}
        {status && !closed && !confirming && (
          <button
            type="button"
            className="support-close-request"
            ref={closeButton}
            onClick={() => setConfirming(true)}
          >
            Close request
          </button>
        )}
      </div>
      {confirming && !closed && (
        <div
          className="support-confirm"
          role="group"
          aria-label="Close this request?"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Escape answers this question; it does not close the whole chat.
            event.preventDefault();
            cancelClose();
          }}
        >
          <span>Close this request? You can't reopen it.</span>
          <button
            type="button"
            className="support-primary"
            disabled={busy}
            onClick={() =>
              void attempt(async () => {
                await closeRequest();
                setConfirming(false);
              })
            }
          >
            Close it
          </button>
          {/* The safe answer has the focus. */}
          <button type="button" autoFocus onClick={cancelClose}>
            Keep it open
          </button>
        </div>
      )}
      {thread.loaded ? (
        <SupportTimeline messages={thread.messages} events={thread.events} audience="customer" />
      ) : (
        <p className="support-loading" role="status">
          {loadFailed ? "Can't reach support. Trying again…" : "Loading your request…"}
        </p>
      )}
      <div className="support-notes">
        {handoff.notice && <p className="support-card">{handoff.notice}</p>}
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
          <button
            type="button"
            className="support-primary"
            onClick={() => dispatch({ type: "new" })}
          >
            Start a new request
          </button>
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
          inputRef={input}
        />
      )}
    </>
  );
}

/** SCRUM-47. The Rally panel while it talks to a person. */
export function SupportPanel({
  isOpenNow,
  transcript,
  close,
  ...shared
}: Shared & {
  /** Whether the team is open, as far as the panel knows. */
  isOpenNow: boolean | null;
  transcript: RallyTurn[];
  close: () => void;
}) {
  const { handoff, dispatch, hours, focusFields, panel } = shared;
  const [unsentReason, setUnsentReason] = useState<string | null>(null);

  useEffect(() => {
    if (handoff.view !== "conversation") return;
    // Shown once, in the conversation it happened in.
    return () => setUnsentReason(null);
  }, [handoff.view, handoff.requestId]);

  if (handoff.view === "details") {
    return (
      <>
        <Header line="A person from our team" close={close} />
        <div className="support-toolbar">
          <BackLink onBack={() => dispatch({ type: "back", finished: false })} />
        </div>
        <div className="support-body">
          <p className="support-intro">Who should we reply to?</p>
          {isOpenNow === false && (
            <p className="support-card is-offline">{offlineDraftNotice(hours)}</p>
          )}
          <GuestDetailsForm
            initial={handoff.guest}
            focusOnShow={focusFields}
            onSubmit={(guest) => dispatch({ type: "details", guest })}
          />
          {!focusFields && <FocusPanel panel={panel} />}
        </div>
      </>
    );
  }
  if (handoff.view === "compose" || handoff.requestId === null) {
    return (
      <Compose
        {...shared}
        isOpenNow={isOpenNow}
        transcript={transcript}
        close={close}
        onUnsent={setUnsentReason}
      />
    );
  }
  // Keyed, so another request starts with a clean thread and its own stream.
  return (
    <Conversation
      key={String(handoff.requestId)}
      {...shared}
      close={close}
      unsentReason={unsentReason}
    />
  );
}

function FocusPanel({ panel }: { panel: RefObject<HTMLDivElement | null> }) {
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  return null;
}
