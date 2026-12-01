import { useEffect } from "react";
import type { SupportId } from "../../services/supportApi";
import { latest } from "../../utils/supportList";
import { Button } from "../ui/Button";
import { Skeleton } from "../ui/Skeleton";
import { RequestRows } from "./RequestRows";
import type { SupportList } from "./useSupportList";

/** SCRUM-116. The profile page's "Support requests": the 3 latest and the way to all of them. */
export function SupportCard({
  support,
  open,
  seeAll,
}: {
  support: SupportList;
  open: (id: SupportId) => void;
  seeAll: () => void;
}) {
  useEffect(() => support.reload(), []);

  return (
    <section className="panel support-profile-card" aria-labelledby="support-card-title">
      <h2 id="support-card-title">Support requests</h2>
      {support.status === "loading" ? (
        <>
          <span className="sr-only" role="status">
            Loading your support requests
          </span>
          <Skeleton style={{ height: 120, borderRadius: 16 }} />
        </>
      ) : support.status === "error" ? (
        <p role="alert">Your requests could not be loaded.</p>
      ) : support.conversations.length === 0 ? (
        <p>You haven't asked our team for help yet.</p>
      ) : (
        <RequestRows conversations={latest(support.conversations)} open={open} />
      )}
      <Button variant="outline" onClick={support.status === "error" ? support.reload : seeAll}>
        {support.status === "error" ? "Try again" : "See all"}
      </Button>
    </section>
  );
}
