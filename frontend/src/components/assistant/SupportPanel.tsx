import { type Dispatch, type RefObject, useEffect, useRef, useState } from "react";
import { type RallyTurn, startConversation, SupportError } from "../../services/supportApi";
import { cleanMessage, offlineDraftNotice, presenceLine } from "../../utils/supportView";
import { CloseButton, CloseQuestion, ConversationView } from "../support/ConversationView";
import { MessageComposer } from "../support/MessageComposer";
import { StatusChip } from "../support/StatusChip";
import { useConversation } from "../support/useConversation";
import { GuestDetailsForm } from "./GuestDetailsForm";
import { HeaderMark } from "./RallyMarks";
import type { Handoff, HandoffEvent } from "./supportHandoff";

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
  /** SCRUM-116. Opens the page that lists the visitor's requests. */
  showRequests: () => void;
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

function Links({ onBack, showRequests }: { onBack: () => void; showRequests: () => void }) {
  return (
    <>
      <button type="button" className="support-back" onClick={onBack}>
        ← Back to Rally
      </button>
      <button type="button" className="support-all" onClick={showRequests}>
        All requests
      </button>
    </>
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
  showRequests,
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
        <Links
          onBack={() => dispatch({ type: "back", finished: false })}
          showRequests={showRequests}
        />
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
  showRequests,
}: Shared & { close: () => void; unsentReason: string | null }) {
  const conversation = useConversation(handoff.requestId!, {
    draft,
    setDraft,
    onGone: () => dispatch({ type: "gone" }),
    onSwitch: (id) => dispatch({ type: "switch", id, notice: OTHER_OPEN_NOTICE }),
    initialError: unsentReason,
    keepFocus: panel,
  });
  const { thread, closed } = conversation;
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    (focusFields ? input.current : panel.current)?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      <Header line={presenceLine(thread)} here={thread.status === "active"} close={close} />
      <div className="support-toolbar">
        <Links
          onBack={() => dispatch({ type: "back", finished: closed })}
          showRequests={showRequests}
        />
        {thread.status && <StatusChip status={thread.status} />}
        <CloseButton conversation={conversation} />
      </div>
      <CloseQuestion conversation={conversation} />
      <ConversationView
        conversation={conversation}
        hours={hours}
        draft={draft}
        setDraft={setDraft}
        inputRef={input}
        notice={handoff.notice}
        afterClosed={
          <button
            type="button"
            className="support-primary"
            onClick={() => dispatch({ type: "new" })}
          >
            Start a new request
          </button>
        }
      />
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
  const { handoff, dispatch, hours, focusFields, panel, showRequests } = shared;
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
          <Links
            onBack={() => dispatch({ type: "back", finished: false })}
            showRequests={showRequests}
          />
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
