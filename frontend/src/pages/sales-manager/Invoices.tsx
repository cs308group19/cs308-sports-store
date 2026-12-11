import { PlannedPage } from "../../components/ui/PlannedPage";

/** SCRUM-41. Planned for the final demo; until then the page says so instead of example data. */
export function Invoices({
  manager = "sales",
}: {
  notify: (s: string) => void;
  manager?: "sales" | "product";
}) {
  return (
    <PlannedPage
      eyebrow={manager === "product" ? "Fulfillment records" : "Financial records"}
      title={manager === "product" ? "Product invoices" : "Invoices"}
      plans={["List the invoices issued in a date range", "Print them", "Save them as a PDF"]}
      cards={["SCRUM-41"]}
    />
  );
}
