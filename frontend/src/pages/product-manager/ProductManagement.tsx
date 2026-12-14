import { PlannedPage } from "../../components/ui/PlannedPage";

/** SCRUM-36/37. Planned for the final demo; until then the page says so instead of example data. */
export function ProductManagement(_props: { notify: (s: string) => void }) {
  return (
    <PlannedPage
      eyebrow="Catalog operations"
      title="Products"
      plans={["Add and remove products", "Add and remove categories", "Edit stock quantities"]}
      cards={["SCRUM-36", "SCRUM-37"]}
    />
  );
}
