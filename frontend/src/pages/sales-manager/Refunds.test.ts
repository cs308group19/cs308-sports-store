import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StaffReturn } from "../../types/returns";
import { sendingEmailIds } from "../../utils/refunds";
import { RefundActions, RefundRow } from "./Refunds";

const request = (overrides: Partial<StaffReturn> = {}): StaffReturn => ({
  id: "5",
  returnNumber: "RET-1",
  orderId: "31",
  orderNumber: "RLY-9",
  orderStatus: "delivered",
  status: "requested",
  reason: "Too small",
  requestedAt: "2026-12-05T07:00:00.000Z",
  items: [
    {
      id: "8",
      orderItemId: "40",
      productId: "7",
      productName: "Match ball",
      quantity: 2,
      unitPricePaid: 16,
      priceTotal: 32,
      taxShare: 2.56,
      refundAmount: 34.56,
    },
  ],
  itemsTotal: 32,
  taxTotal: 2.56,
  refundAmount: 34.56,
  refundedAt: null,
  rejectionReason: null,
  customer: { id: "c1", name: "Ada Owner", email: "ada@example.invalid" },
  purchasedAt: "2026-12-01T07:00:00.000Z",
  daysSincePurchase: 4,
  resolvedAt: null,
  resolvedBy: null,
  emailSentAt: null,
  ...overrides,
});

const noop = () => {};
const actions = (row: StaffReturn, confirming: "receive" | "approve" | "reject" | null = null, reason = "") =>
  renderToStaticMarkup(
    createElement(RefundActions, {
      row,
      confirming,
      reason,
      busy: false,
      onAsk: noop,
      onReason: noop,
      onConfirm: noop,
      onKeep: noop,
    }),
  );

/** SCRUM-46. The sales manager's refund requests page. */
describe("Refunds", () => {
  it("puts the focus on Keep, the safe answer, in every confirm box", () => {
    for (const [status, action] of [
      ["requested", "receive"],
      ["received", "approve"],
      ["received", "reject"],
    ] as const) {
      const html = actions(request({ status }), action);
      expect(html).toMatch(/<button[^>]*autofocus=""[^>]*>Keep<\/button>/);
      expect(html.match(/autofocus/g)).toHaveLength(1);
    }
  });

  it("shows the buttons that fit each status", () => {
    expect(actions(request())).toContain("Mark received");
    expect(actions(request())).not.toContain("Approve refund");
    expect(actions(request({ status: "received" }))).toContain("Approve refund");
    expect(actions(request({ status: "received" }))).not.toContain("Mark received");
    for (const status of ["refunded", "rejected"] as const) {
      const html = actions(request({ status }));
      expect(html).not.toContain("<button");
    }
  });

  it("waits for the rest of the order: Approve refund is disabled, Reject is not, and the row says why", () => {
    const waiting = request({ status: "received", orderStatus: "processing" });
    const html = actions(waiting);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve refund/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Reject/);
    const shown = renderToStaticMarkup(createElement(RefundRow, { row: waiting, actions: null }));
    expect(shown).toContain('<small class="refund-meta">Waiting for the rest of the order to be delivered</small>');

    const ready = request({ status: "received", orderStatus: "delivered" });
    expect(actions(ready)).not.toMatch(/disabled=""/);
    expect(renderToStaticMarkup(createElement(RefundRow, { row: ready, actions: null }))).not.toContain(
      "Waiting for the rest",
    );
  });

  it("tells two sizes of one product apart, and shows no size label without one", () => {
    const [line] = request().items;
    const items = [
      { ...line!, size: "41" },
      { ...line!, orderItemId: "41", size: "42" },
      { ...line!, orderItemId: "42" },
    ];
    const html = renderToStaticMarkup(createElement(RefundRow, { row: request({ items }), actions: null }));
    expect(html).toContain("<small>Size 41 · 2 × Price paid");
    expect(html).toContain("<small>Size 42 · 2 × Price paid");
    expect(html).toContain("<small>2 × Price paid");
  });

  it("asks before approving, and needs a reason before rejecting", () => {
    expect(actions(request({ status: "received" }), "approve")).toContain("Yes, approve refund");
    const empty = actions(request(), "reject");
    expect(empty).toContain("Reason for the customer");
    expect(empty).toMatch(/<button[^>]*disabled=""[^>]*>Yes, reject/);
    expect(actions(request(), "reject", "Worn")).not.toMatch(/<button[^>]*disabled=""[^>]*>Yes, reject/);
  });

  it("shows the customer, the price paid, the split and the days since purchase", () => {
    const html = renderToStaticMarkup(
      createElement(
        "table",
        null,
        createElement("tbody", null, createElement(RefundRow, { row: request(), actions: null })),
      ),
    );
    expect(html).toContain("Ada Owner");
    expect(html).toContain("ada@example.invalid");
    expect(html).toContain("RLY-9");
    expect(html).toContain("4 days since purchase");
    expect(html).toContain("2 × Price paid $16.00 = $32.00 · tax $2.56 · $34.56");
    expect(html).toContain('<td class="refund-total-cell"><b>$34.56</b><small>$32.00 + $2.56 tax</small></td>');
    expect(html).not.toContain('class="refund-amount"');
    expect(html).toContain("Requested");
  });

  it("says 1 day, not 1 days", () => {
    const html = renderToStaticMarkup(
      createElement(
        "table",
        null,
        createElement(
          "tbody",
          null,
          createElement(RefundRow, { row: request({ daysSincePurchase: 1 }), actions: null }),
        ),
      ),
    );
    expect(html).toContain("1 day since purchase");
  });

  it("shows who approved and whether the email was sent", () => {
    const html = renderToStaticMarkup(
      createElement(
        "table",
        null,
        createElement(
          "tbody",
          null,
          createElement(RefundRow, {
            row: request({
              status: "refunded",
              resolvedBy: "Sam Sales",
              emailSentAt: "2026-12-05T07:01:00.000Z",
            }),
            actions: null,
          }),
        ),
      ),
    );
    expect(html).toContain("Approved by Sam Sales");
    expect(html).toContain("Email sent 5 Dec 2026, 10:01");
  });

  it("says the email is being sent for 30 s after each decision, for two rows decided 1 s apart", () => {
    const first = request({ id: "5", status: "refunded", resolvedBy: "Sam Sales", emailSentAt: null });
    const second = request({ id: "6", status: "rejected", resolvedBy: "Sam Sales", emailSentAt: null });
    const decidedAt = { "5": 100_000, "6": 101_000 };
    const table = (now: number) => {
      const ids = sendingEmailIds(decidedAt, now);
      return [first, second].map((row) =>
        renderToStaticMarkup(
          createElement(
            "table",
            null,
            createElement("tbody", null, createElement(RefundRow, { row, actions: null, justDecided: ids.includes(row.id) })),
          ),
        ),
      );
    };
    const [firstSoon, secondSoon] = table(129_000);
    expect(firstSoon).toContain("Sending email…");
    expect(secondSoon).toContain("Sending email…");
    const [firstLater, secondLater] = table(130_500);
    expect(firstLater).toContain("Email not sent");
    expect(firstLater).not.toContain("Sending email…");
    expect(secondLater).toContain("Sending email…");
  });

  const rowHtml = (props: Partial<Parameters<typeof RefundRow>[0]>) =>
    renderToStaticMarkup(
      createElement(
        "table",
        null,
        createElement("tbody", null, createElement(RefundRow, { row: request(), actions: null, ...props })),
      ),
    );

  it("shows Sending email… for a request just approved", () => {
    const html = rowHtml({ row: request({ status: "refunded", emailSentAt: null }), justDecided: true });
    expect(html).toContain("Refunded");
    expect(html).toContain("Sending email…");
  });

  it("keeps a failed action's message in the row as an alert", () => {
    const html = rowHtml({ error: "This return was rejected, so it can no longer change." });
    expect(html).toContain(
      '<p role="alert" class="return-form-error">This return was rejected, so it can no longer change.</p>',
    );
    expect(rowHtml({})).not.toContain('role="alert"');
  });
});
