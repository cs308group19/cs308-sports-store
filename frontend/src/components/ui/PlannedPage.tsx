import { DashboardShell } from "../layout/DashboardShell";

export const PLANNED_LINE = "Planned for the final demo";

/**
 * SCRUM-133. A staff page that is not built yet. It says so and lists what it will do, instead of
 * showing example numbers that look real.
 */
export function PlannedPage({
  eyebrow,
  title,
  plans,
  cards,
}: {
  eyebrow: string;
  title: string;
  /** What the finished page will do, one short line each. */
  plans: string[];
  /** The Jira card keys, e.g. "SCRUM-41". */
  cards: string[];
}) {
  return (
    <DashboardShell eyebrow={eyebrow} title={title}>
      <section className="panel planned-page" aria-label={`${title}: planned`}>
        <p className="planned-page-status">{PLANNED_LINE}</p>
        <ul>
          {plans.map((plan) => (
            <li key={plan}>{plan}</li>
          ))}
        </ul>
        <p className="planned-page-cards">{cards.join(" · ")}</p>
      </section>
    </DashboardShell>
  );
}
