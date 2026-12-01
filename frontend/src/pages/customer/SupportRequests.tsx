import { useEffect } from "react";
import { RequestRows } from "../../components/support/RequestRows";
import type { SupportList } from "../../components/support/useSupportList";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import type { SupportId } from "../../services/supportApi";
import { newestFirst } from "../../utils/supportList";

/** SCRUM-116. "My support requests", for a customer or for the requests saved in this browser. */
export function SupportRequests({
  support,
  signedIn,
  open,
  signIn,
  shop,
}: {
  support: SupportList;
  signedIn: boolean;
  open: (id: SupportId) => void;
  signIn: () => void;
  shop: () => void;
}) {
  // Opening the page shows how things stand now.
  useEffect(() => support.reload(), []);

  return (
    <div className="page narrow support-page">
      <div className="page-heading">
        <span className="eyebrow">Help</span>
        <h1>My support requests</h1>
        {!signedIn && (
          <p>
            These are the requests saved in this browser. The private link in our emails opens a
            request here too.{" "}
            <button type="button" className="support-inline-link" onClick={signIn}>
              Sign in
            </button>{" "}
            to see the ones in your account.
          </p>
        )}
      </div>
      {support.status === "loading" ? (
        <>
          <span className="sr-only" role="status">
            Loading your support requests
          </span>
          <Skeleton style={{ height: 240, borderRadius: 26 }} />
        </>
      ) : support.status === "error" ? (
        <div className="empty-state" role="alert">
          <h2>Your requests could not be loaded</h2>
          <p>Check your connection and try again.</p>
          <Button onClick={support.reload}>Try again</Button>
        </div>
      ) : support.conversations.length === 0 ? (
        <EmptyState
          icon="chat"
          title="No support requests yet"
          text="Open the Rally chat at the bottom right and choose “Talk to a person” to ask our team."
          action="Go to the shop"
          onAction={shop}
        />
      ) : (
        <RequestRows conversations={newestFirst(support.conversations)} open={open} />
      )}
    </div>
  );
}
