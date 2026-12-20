import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { assertCurrentApiUser } from "../../lib/api";
import {
  approveRefund,
  fetchStaffReturns,
  markReturnReceived,
  refundErrorMessage,
  rejectReturn,
} from "../../services/refundApi";
import type { StaffReturn } from "../../types/returns";
import { money } from "../../utils/format";
import {
  ACTION_LABEL,
  approveBlocked,
  CONFIRM_LABEL,
  confirmQuestion,
  countByTab,
  decisionLine,
  doneMessage,
  EMAIL_CHECK_MS,
  emailLine,
  emailStillSending,
  filterReturns,
  formatDateTime,
  REFUND_TABS,
  type RefundAction,
  refundActions,
  REFUNDS_REFRESH_MS,
  type RefundTab,
  quietReloadAllowed,
  RETURN_STATUS_LABEL,
  returnStatusClass,
  WAITING_FOR_DELIVERY,
} from "../../utils/refunds";
import { createNewestLoader } from "../../utils/newestLoad";
import { MAX_REASON_LENGTH } from "../../utils/returns";

type LoadState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready" };

/**
 * The buttons of one request, from its status: Mark received / Approve refund / Reject. Each asks
 * on the page first; Reject also asks for the reason the customer will read.
 */
export function RefundActions({
  row,
  confirming,
  reason,
  busy,
  onAsk,
  onReason,
  onConfirm,
  onKeep,
}: {
  row: Pick<StaffReturn, "returnNumber" | "status" | "orderStatus" | "refundAmount">;
  confirming: RefundAction | null;
  reason: string;
  busy: boolean;
  onAsk: (action: RefundAction) => void;
  onReason: (reason: string) => void;
  onConfirm: (action: RefundAction) => void;
  onKeep: () => void;
}) {
  const actions = refundActions(row.status);
  if (actions.length === 0) return <span className="muted">-</span>;
  if (confirming) {
    const needsReason = confirming === "reject";
    return (
      <div className="refund-confirm" role="group" aria-label={`${ACTION_LABEL[confirming]} ${row.returnNumber}`}>
        <p>{confirmQuestion(confirming, row)}</p>
        {needsReason && (
          <label>
            Reason for the customer
            <textarea
              rows={2}
              maxLength={MAX_REASON_LENGTH}
              value={reason}
              disabled={busy}
              onChange={(event) => onReason(event.target.value)}
            />
          </label>
        )}
        <span className="button-group">
          <Button
            variant={confirming === "reject" ? "dark" : "primary"}
            disabled={busy || (needsReason && reason.trim() === "")}
            onClick={() => onConfirm(confirming)}
          >
            {busy ? "Saving..." : CONFIRM_LABEL[confirming]}
          </Button>
          <Button variant="outline" disabled={busy} onClick={onKeep}>
            Keep
          </Button>
        </span>
      </div>
    );
  }
  return (
    <span className="button-group">
      {actions.map((action) => (
        <Button
          key={action}
          variant={action === "reject" ? "outline" : "primary"}
          disabled={busy || (action === "approve" && approveBlocked(row))}
          onClick={() => onAsk(action)}
        >
          {ACTION_LABEL[action]}
        </Button>
      ))}
    </span>
  );
}

/**
 * One request: customer, order, the returned items with the price paid, amounts and status.
 * `justDecided` is true for the request the manager has just approved or rejected.
 */
export function RefundRow({
  row,
  actions,
  justDecided = false,
}: {
  row: StaffReturn;
  actions: React.ReactNode;
  justDecided?: boolean;
}) {
  const decision = decisionLine(row);
  const email = emailLine(row, justDecided);
  return (
    <tr>
      <td>
        <b>{row.returnNumber}</b>
        <small className="refund-meta">Asked {formatDateTime(row.requestedAt)}</small>
      </td>
      <td>
        <span className="delivery-customer">
          <b>{row.customer.name}</b>
          <span>{row.customer.email}</span>
        </span>
      </td>
      <td>
        {row.orderNumber}
        <small className="refund-meta">{row.daysSincePurchase} days since purchase</small>
      </td>
      <td>
        <ul className="refund-items">
          {row.items.map((item) => (
            <li key={item.orderItemId}>
              <b>{item.productName}</b>
              <small>
                {item.quantity} × Price paid {money(item.unitPricePaid)} = {money(item.priceTotal)} · tax{" "}
                {money(item.taxShare)} · {money(item.refundAmount)}
              </small>
            </li>
          ))}
        </ul>
        <small className="refund-meta">Reason: {row.reason}</small>
      </td>
      <td className="refund-total-cell">
        <b>{money(row.refundAmount)}</b>
        <small>
          {money(row.itemsTotal)} + {money(row.taxTotal)} tax
        </small>
      </td>
      <td>
        <span className={`status ${returnStatusClass(row.status)}`}>{RETURN_STATUS_LABEL[row.status]}</span>
        {approveBlocked(row) && <small className="refund-meta">{WAITING_FOR_DELIVERY}</small>}
        {decision && <small className="refund-meta">{decision}</small>}
        {row.rejectionReason && <small className="refund-meta">“{row.rejectionReason}”</small>}
        {email && <small className="refund-meta">{email}</small>}
      </td>
      <td>{actions}</td>
    </tr>
  );
}

/**
 * SCRUM-46. The sales manager's refund requests. Course requirement 16: the sales manager evaluates
 * each return and, once the product is back in the store, authorizes the refund. The server decides
 * every rule; this page only shows the buttons that fit each status.
 */
export function Refunds({ notify, userId }: { notify: (s: string) => void; userId: string }) {
  const [rows, setRows] = useState<StaffReturn[]>([]);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [tab, setTab] = useState<RefundTab>("requested");
  /** The request waiting for its "Yes", what is being confirmed, and the rejection reason typed. */
  const [confirming, setConfirming] = useState<{
    id: string;
    action: RefundAction;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  /** The request just approved or rejected whose email had not gone out when the server answered. */
  const [justDecided, setJustDecided] = useState<string | null>(null);
  const emailCheck = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(emailCheck.current);
    };
  }, []);

  /**
   * Only the newest load's answer is used, and only while this account is still signed in: the
   * quiet reload, the email check and the reload after an action can be in flight together.
   */
  const loader = useMemo(
    () =>
      createNewestLoader(async () => {
        if (!mounted.current) return false;
        try {
          await assertCurrentApiUser(userId);
        } catch {
          return false;
        }
        return true;
      }),
    [userId],
  );
  useEffect(() => () => loader.cancel(), [loader]);

  /** A quiet load keeps the rows on screen: no skeleton, and a failure changes nothing. */
  const load = useCallback(
    async (options: { quiet?: boolean } = {}) => {
      const quiet = options.quiet ?? false;
      if (!quiet) setState({ kind: "loading" });
      await loader.load(() => fetchStaffReturns(userId), {
        quiet,
        show: (fresh) => {
          setRows(fresh);
          setState({ kind: "ready" });
        },
        fail: (error) =>
          setState({
            kind: "error",
            message: refundErrorMessage(error, "Could not load the refund requests. Please try again."),
          }),
      });
    },
    [loader, userId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // New requests from customers appear without a refresh: a quiet reload every 10 seconds, never
  // while a confirm box is open or a save is running. The selected tab stays as it is.
  const isConfirming = confirming !== null;
  const isSaving = saving !== null;
  useEffect(() => {
    const timer = setInterval(() => {
      if (quietReloadAllowed({ hidden: document.hidden, confirming: isConfirming, saving: isSaving })) {
        void load({ quiet: true });
      }
    }, REFUNDS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [isConfirming, isSaving, load]);

  /** The email goes out just after the answer: show "Sending email…", then look again in 2 s. */
  function checkEmailSoon(saved: StaffReturn) {
    if (!emailStillSending(saved)) return;
    setJustDecided(saved.id);
    clearTimeout(emailCheck.current);
    emailCheck.current = setTimeout(async () => {
      await load({ quiet: true });
      if (mounted.current) setJustDecided(null);
    }, EMAIL_CHECK_MS);
  }

  async function run(row: StaffReturn, action: RefundAction) {
    setSaving(row.id);
    try {
      const saved =
        action === "receive"
          ? await markReturnReceived(row.id, userId)
          : action === "approve"
            ? await approveRefund(row.id, userId)
            : await rejectReturn(row.id, reason.trim(), userId);
      if (mounted.current) {
        notify(doneMessage(saved));
        checkEmailSoon(saved);
      }
    } catch (error) {
      // A 409 says why (for example someone else has just approved it).
      if (mounted.current) notify(refundErrorMessage(error, "Could not save the change. Please try again."));
    } finally {
      if (mounted.current) {
        setSaving(null);
        setConfirming(null);
        setReason("");
      }
      void load({ quiet: true });
    }
  }

  const counts = countByTab(rows);
  const visible = filterReturns(rows, tab);

  return (
    <DashboardShell eyebrow="Returns & refunds" title="Refund requests">
      {state.kind === "error" ? (
        <div className="empty">
          <p role="alert">{state.message}</p>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      ) : (
        <>
          <div className="pricing-toolbar">
            <div className="auth-tabs" role="tablist" aria-label="Filter refund requests by status">
              {REFUND_TABS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  className={tab === key ? "active" : ""}
                  onClick={() => setTab(key)}
                >
                  {label} ({counts[key]})
                </button>
              ))}
            </div>
            <small>
              Mark a return received when the product is back in the store. Approving refunds the price paid with its
              tax share, puts the products back in stock and emails the customer.
            </small>
          </div>
          <div className="table-wrap pricing-table refund-table" aria-busy={state.kind === "loading"}>
            {state.kind === "loading" ? (
              <div className="table-skeleton" role="status">
                <span className="sr-only">Loading the refund requests</span>
                {[0, 1, 2].map((row) => (
                  <Skeleton key={row} style={{ height: 40 }} />
                ))}
              </div>
            ) : visible.length === 0 ? (
              <p className="empty" role="status">
                {rows.length === 0 ? "No return requests yet." : "No requests in this view."}
              </p>
            ) : (
              <table>
                <caption className="sr-only">Refund requests</caption>
                <thead>
                  <tr>
                    <th scope="col">Return</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Order</th>
                    <th scope="col">Items</th>
                    <th scope="col">Refund</th>
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <RefundRow
                      key={row.id}
                      row={row}
                      justDecided={justDecided === row.id}
                      actions={
                        <RefundActions
                          row={row}
                          confirming={confirming?.id === row.id ? confirming.action : null}
                          reason={reason}
                          busy={saving === row.id}
                          onAsk={(action) => {
                            setReason("");
                            setConfirming({ id: row.id, action });
                          }}
                          onReason={setReason}
                          onConfirm={(action) => void run(row, action)}
                          onKeep={() => setConfirming(null)}
                        />
                      }
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </DashboardShell>
  );
}
