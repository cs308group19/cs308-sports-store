import { PlannedPage } from "../../components/ui/PlannedPage";

/** SCRUM-38/40. Planned for the final demo; until then the page says so instead of example data. */
export function Pricing(_props: { notify: (s: string) => void }) {
  return (
    <PlannedPage
      eyebrow="Merchandising"
      title="Prices & discounts"
      plans={[
        "Set product prices",
        "Put a discount on selected products",
        "Notify customers who have those products in their wishlist",
      ]}
      cards={["SCRUM-38", "SCRUM-40"]}
    />
  );
}
