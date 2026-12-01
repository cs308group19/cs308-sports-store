import { useCallback, useEffect, useRef, useState } from "react";
import {
  CloseButton,
  CloseQuestion,
  ConversationView,
} from "../../components/support/ConversationView";
import { StatusChip } from "../../components/support/StatusChip";
import { useConversation } from "../../components/support/useConversation";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { fetchContact } from "../../services/assistantApi";
import {
  linkGuestRequests,
  openRequestLink,
  SupportError,
  type SupportId,
} from "../../services/supportApi";
import { presenceLine } from "../../utils/supportView";

const DEFAULT_HOURS = "weekdays 09:00–18:00";
const OTHER_OPEN_NOTICE = "You already have an open request. Continue here.";

interface PageActions {
  openList: () => void;
  signedIn: boolean;
  signIn: () => void;
}

function Unavailable({
  title,
  text,
  retry,
  openList,
  signedIn,
  signIn,
}: PageActions & { title: string; text: string; retry?: () => void }) {
  return (
    <div className="empty-state" role="alert">
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="support-page-actions">
        {retry && <Button onClick={retry}>Try again</Button>}
        <Button variant={retry ? "outline" : "primary"} onClick={openList}>
          My support requests
        </Button>
        {!signedIn && (
          <Button variant="outline" onClick={signIn}>
            Sign in
          </Button>
        )}
      </div>
    </div>
  );
}

function Conversation({
  id,
  notice,
  openRequest,
  ...actions
}: PageActions & {
  id: SupportId;
  notice: string | null;
  openRequest: (id: SupportId, notice?: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [gone, setGone] = useState(false);
  const [hours, setHours] = useState(DEFAULT_HOURS);
  const card = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const conversation = useConversation(id, {
    draft,
    setDraft,
    onGone: () => setGone(true),
    onSwitch: (other) => openRequest(other, OTHER_OPEN_NOTICE),
    keepFocus: card,
  });
  const { thread } = conversation;

  useEffect(() => {
    fetchContact().then(
      (contact) => setHours(contact.hours),
      () => undefined,
    );
  }, []);

  if (gone) {
    return (
      <Unavailable
        {...actions}
        title="This request isn't available here"
        text="If you got an email from us, open the link in it. A request that moved to an account shows after you sign in to it."
      />
    );
  }
  return (
    <>
      <div className="support-page-bar">
        <button type="button" className="support-back" onClick={actions.openList}>
          ← All requests
        </button>
        {thread.status && <StatusChip status={thread.status} />}
        <span className="support-presence" role="status">
          {presenceLine(thread)}
        </span>
        <CloseButton conversation={conversation} />
      </div>
      <div className="support-page-card" ref={card} tabIndex={-1}>
        <CloseQuestion conversation={conversation} />
        <ConversationView
          conversation={conversation}
          hours={hours}
          draft={draft}
          setDraft={setDraft}
          inputRef={input}
          notice={notice}
          afterClosed={
            <button type="button" className="support-primary" onClick={actions.openList}>
              All requests
            </button>
          }
        />
      </div>
    </>
  );
}

type LinkState =
  | { phase: "opening" }
  | { phase: "failed"; title: string; text: string; again: boolean }
  | { phase: "open" };

/**
 * SCRUM-116. One request on its own page. Reached from the list, or from the private link in an
 * email, whose token is exchanged here and then removed from the address bar.
 */
export function SupportRequestPage({
  id,
  linkToken,
  linkUsed,
  openRequest,
  notice,
  ...actions
}: PageActions & {
  id: SupportId;
  /** The `t` of an emailed link, until it has been used. */
  linkToken: string | null;
  /** The token is spent: take it out of the address and forget it. */
  linkUsed: () => void;
  openRequest: (id: SupportId, notice?: string) => void;
  /** Why this request is showing, when that needs saying. */
  notice: string | null;
}) {
  const [link, setLink] = useState<LinkState>(linkToken ? { phase: "opening" } : { phase: "open" });
  const { signedIn } = actions;

  const openLink = useCallback(
    async (token: string, stillHere: () => boolean) => {
      setLink({ phase: "opening" });
      try {
        await openRequestLink(id, token);
        // A signed-in customer with this email takes the request into their account right away.
        if (signedIn) await linkGuestRequests().catch(() => 0);
        if (!stillHere()) return;
        linkUsed();
        setLink({ phase: "open" });
      } catch (error) {
        if (!stillHere()) return;
        const failure = error instanceof SupportError ? error : new SupportError("server");
        const final = failure.kind === "not-found" || failure.kind === "gone";
        // A link that cannot work is dropped from the address; another failure keeps it.
        if (final) linkUsed();
        setLink({
          phase: "failed",
          title: final ? "This link doesn't work" : "We couldn't open your link",
          text:
            failure.kind === "not-found"
              ? "Check that you opened the whole link from our email."
              : failure.message,
          again: !final,
        });
      }
    },
    [id, signedIn, linkUsed],
  );

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    if (linkToken) void openLink(linkToken, () => mounted.current);
    return () => {
      mounted.current = false;
    };
    // Once for this page; `linkUsed` clearing the token must not start it again.
  }, []);

  return (
    <div className="page narrow support-page">
      <div className="page-heading">
        <span className="eyebrow">Help</span>
        <h1>Request #{id}</h1>
      </div>
      {link.phase === "opening" ? (
        <>
          <span className="sr-only" role="status">
            Opening your request
          </span>
          <Skeleton style={{ height: 320, borderRadius: 26 }} />
        </>
      ) : link.phase === "failed" ? (
        <Unavailable
          {...actions}
          title={link.title}
          text={link.text}
          retry={
            link.again && linkToken
              ? () => void openLink(linkToken, () => mounted.current)
              : undefined
          }
        />
      ) : (
        <Conversation id={id} notice={notice} openRequest={openRequest} {...actions} />
      )}
    </div>
  );
}
