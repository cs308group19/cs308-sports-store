import { PlannedPage } from "../../components/ui/PlannedPage";

/** SCRUM-46. Planned for the final demo; until then the page says so instead of example data. */
export function Refunds(_props: { notify: (s: string) => void }) {
  return (
    <PlannedPage
      eyebrow="Returns & refunds"
      title="Refund requests"
      plans={[
        "Approve refund requests",
        "Put refunded items back in stock",
        "Email the customer the refunded amount",
      ]}
      cards={["SCRUM-46"]}
    />
  );
}
