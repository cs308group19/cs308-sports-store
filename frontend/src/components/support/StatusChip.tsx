import type { SupportStatus } from "../../services/supportApi";
import { STATUS_LABELS, statusChipClass } from "../../utils/supportView";

/** SCRUM-47. The status as a rounded chip: always with its name, never colour alone. */
export function StatusChip({ status }: { status: SupportStatus }) {
  return <span className={statusChipClass(status)}>{STATUS_LABELS[status]}</span>;
}
