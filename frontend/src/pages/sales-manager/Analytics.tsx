import { PlannedPage } from "../../components/ui/PlannedPage";

/** SCRUM-42. Planned for the final demo; until then the page says so instead of example data. */
export function Analytics() {
  return (
    <PlannedPage
      eyebrow="Sales performance"
      title="Revenue overview"
      plans={["Revenue and profit between two dates", "A chart of both over that range"]}
      cards={["SCRUM-42"]}
    />
  );
}
