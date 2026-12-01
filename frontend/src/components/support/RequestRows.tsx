import type { SupportConversation, SupportId } from "../../services/supportApi";
import { requestDate, updatedLabel } from "../../utils/supportList";
import { StatusChip } from "./StatusChip";

/** SCRUM-116. Requests as rows: date, first message, status and last update. */
export function RequestRows({
  conversations,
  open,
}: {
  conversations: SupportConversation[];
  open: (id: SupportId) => void;
}) {
  const now = new Date();
  return (
    <ul className="request-rows">
      {conversations.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={() => open(row.id)}>
            <span className="request-top">
              <time dateTime={row.createdAt}>{requestDate(row.createdAt)}</time>
              <StatusChip status={row.status} />
            </span>
            <span className="request-preview">{row.preview}</span>
            <span className="request-updated">{updatedLabel(row, now)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
