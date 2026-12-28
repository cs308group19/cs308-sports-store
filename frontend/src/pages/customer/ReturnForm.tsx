import { useEffect, useRef } from "react";
import { Button } from "../../components/ui/Button";
import type { OrderHistoryItem } from "../../types/orderHistory";
import { money } from "../../utils/format";
import { MAX_REASON_LENGTH, type ReturnDraft, returnableLines } from "../../utils/returns";

/**
 * SCRUM-45. The return form of one order: each product that can be returned with a checkbox and a
 * quantity, so the customer returns only what they choose, and the reason.
 */
export function ReturnForm({
  order,
  draft,
  busy,
  error,
  onChange,
  onSubmit,
  onClose,
}: {
  order: Pick<OrderHistoryItem, "orderNumber" | "items">;
  draft: ReturnDraft;
  busy: boolean;
  error: string | null;
  onChange: (draft: ReturnDraft) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // When the form opens, bring it into view and move the focus to its heading, so a keyboard or
  // screen reader user lands in it. It runs once: the form is mounted each time it opens.
  useEffect(() => {
    heading.current?.scrollIntoView({ block: "nearest" });
    heading.current?.focus();
  }, []);

  function toggle(lineId: string, on: boolean) {
    const chosen = { ...draft.chosen };
    if (on) chosen[lineId] = "1";
    else delete chosen[lineId];
    onChange({ ...draft, chosen });
  }

  return (
    <form
      className="return-form"
      aria-label={`Return items of order ${order.orderNumber}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h3 ref={heading} tabIndex={-1}>
        Return items
      </h3>
      <p className="return-form-note">
        Refunds are the price you paid plus its share of the tax; delivery is not refunded. The sales manager
        decides once the store has the items back and the whole order is delivered.
      </p>
      <ul>
        {returnableLines(order).map((line) => {
          const id = String(line.id);
          const chosen = draft.chosen[id] !== undefined;
          return (
            <li key={id}>
              <label>
                <input
                  type="checkbox"
                  checked={chosen}
                  disabled={busy}
                  onChange={(event) => toggle(id, event.target.checked)}
                />
                <span>
                  <b>{line.name}</b>
                  <small>
                    {line.size && `Size ${line.size} · `}Paid {money(line.unitPricePaid)} each · up to {line.returnableQuantity}
                  </small>
                </span>
              </label>
              {chosen && (
                <label className="return-form-quantity">
                  Quantity
                  <select
                    value={draft.chosen[id]}
                    disabled={busy}
                    onChange={(event) =>
                      onChange({ ...draft, chosen: { ...draft.chosen, [id]: event.target.value } })
                    }
                  >
                    {Array.from({ length: line.returnableQuantity }, (_, index) => (
                      <option key={index + 1} value={String(index + 1)}>
                        {index + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <label className="return-form-reason">
        Why are you returning it?
        <textarea
          value={draft.reason}
          maxLength={MAX_REASON_LENGTH}
          rows={3}
          disabled={busy}
          onChange={(event) => onChange({ ...draft, reason: event.target.value })}
        />
      </label>
      {error && (
        <p className="return-form-error" role="alert">
          {error}
        </p>
      )}
      <span className="button-group">
        <Button type="submit" disabled={busy}>
          {busy ? "Sending..." : "Request return"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </span>
    </form>
  );
}
