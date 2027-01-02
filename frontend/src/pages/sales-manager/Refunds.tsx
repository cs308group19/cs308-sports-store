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
  closeBoxOf,
  CONFIRM_LABEL,
  confirmQuestion,
  confirmStillOpen,
  countByTab,
  decisionLine,
  doneMessage,
  EMAIL_CHECKS_MS,
  EMAIL_SENDING_MS,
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
  sendingEmailIds,
  tabAfterAction,
  WAITING_FOR_DELIVERY,
} from "../../utils/refunds";
import { createNewestLoader } from "../../utils/newestLoad";
import { MAX_REASON_LENGTH } from "../../utils/returns";
import type { Notify } from "../../components/ui/Toast";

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
          {/* The safe answer has the focus, so Enter right after the click changes nothing. */}
          <Button variant="outline" disabled={busy} onClick={onKeep} autoFocus>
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

/** "1 day since purchase", "4 days since purchase". */
const daysSince = (days: number) => `${days} ${days === 1 ? "day" : "days"} since purchase`;

/**
 * One request: customer, order, the returned items with the price paid, amounts and status.
 * `justDecided` is true while the request's email may still be on its way (up to 30 s after the
 * manager approved or rejected it).
 */
export function RefundRow({
  row,
  actions,
  justDecided = false,
  error = null,
}: {
  row: StaffReturn;
  actions: React.ReactNode;
  justDecided?: boolean;
  /** Why the last action on this request failed; shown until the next action on it. */
  error?: string | null;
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
        <small className="refund-meta">{daysSince(row.daysSincePurchase)}</small>
      </td>
      <td>
        <ul className="refund-items">
          {row.items.map((item) => (
            <li key={item.orderItemId}>
              <b>{item.productName}</b>
              <small>
                {item.size && `Size ${item.size} · `}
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
      <td>
        {actions}
        {error && (
          <p role="alert" className="return-form-error">
            {error}
          </p>
        )}
      </td>
    </tr>
  );
}

/**
 * SCRUM-46. The sales manager's refund requests. Course requirement 16: the sales manager evaluates
 * each return and, once the product is back in the store, authorizes the refund. The server decides
 * every rule; this page only shows the buttons that fit each status.
 */
export function Refunds({ notify, userId }: { notify: Notify; userId: string }) {
  const [rows, setRows] = useState<StaffReturn[]>([]);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [tab, setTab] = useState<RefundTab>("requested");
  /**
   * The request waiting for its "Yes", what is being confirmed, and the rejection reason typed in
   * its box. The reason lives in the box, so finishing another request's action cannot wipe it.
   */
  const [confirming, setConfirming] = useState<{
    id: string;
    action: RefundAction;
    reason: string;
  } | null>(null);
  /** The newest `confirming`, for `run`: its own copy is old by the time the server answers. */
  const confirmingNow = useRef(confirming);
  useLayoutEffect(() => {
    confirmingNow.current = confirming;
  }, [confirming]);
  const [saving, setSaving] = useState<string | null>(null);
  /** The request whose last action failed, and why. Cleared by the next action on it or a tab click. */
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  /** Requests just approved or rejected whose email had not gone out yet: id → decision time. */
  const [decidedAt, setDecidedAt] = useState<Record<string, number>>({});
  /** The pending email checks of each of those requests. */
  const emailChecks = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    const checks = emailChecks.current;
    return () => {
      mounted.current = false;
      for (const timers of checks.values()) timers.forEach(clearTimeout);
      checks.clear();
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

  // A confirm box whose request moved (another tab, or someone else decided it) closes, so the quiet
  // reload starts again and the row shows the buttons of its new status.
  useEffect(() => {
    if (confirming && !confirmStillOpen(confirming, rows, tab)) {
      setConfirming(null);
    }
  }, [rows, tab, confirming]);

  /**
   * The email goes out just after the answer and the mail server can be slow: show "Sending email…"
   * and check again quietly at 2, 5, 10 and 20 s. These checks run even while a confirm box is open
   * on another row. The last check at 30 s also ends "Sending email…" for this request.
   */
  function checkEmailSoon(saved: StaffReturn) {
    if (!emailStillSending(saved)) return;
    const id = saved.id;
    setDecidedAt((previous) => ({ ...previous, [id]: Date.now() }));
    emailChecks.current.get(id)?.forEach(clearTimeout);
    const timers = EMAIL_CHECKS_MS.map((ms) => setTimeout(() => void load({ quiet: true }), ms));
    timers.push(
      setTimeout(async () => {
        try {
          await load({ quiet: true });
        } finally {
          emailChecks.current.delete(id);
          if (mounted.current) {
            setDecidedAt(({ [id]: _done, ...others }) => others);
          }
        }
      }, EMAIL_SENDING_MS),
    );
    emailChecks.current.set(id, timers);
  }

  /** `reason` is the text in the box when "Yes, reject" was clicked; only a reject sends it. */
  async function run(row: StaffReturn, action: RefundAction, reason: string) {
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
        if (action !== "receive") {
          // The row keeps its place on screen: show the saved row at once, in the tab of its new
          // status. "Mark received" keeps the tab, so the Requested list can be worked through.
          // A box the manager opened on another request meanwhile keeps the tab as it is.
          const openBox = confirmingNow.current;
          const otherBoxOpen = openBox !== null && openBox.id !== row.id;
          setRows((current) => current.map((one) => (one.id === saved.id ? saved : one)));
          setTab((current) => tabAfterAction(current, saved.status, otherBoxOpen));
        }
      }
    } catch (error) {
      // A 409 says why (for example someone else has just approved it). It also stays in the row.
      const message = refundErrorMessage(error, "Could not save the change. Please try again.");
      if (mounted.current) {
        setRowError({ id: row.id, message });
        notify(message, "warning");
      }
    } finally {
      // Only this request's box and "Saving..." end: a box open on another request stays.
      if (mounted.current) {
        setSaving((current) => (current === row.id ? null : current));
        setConfirming((current) => closeBoxOf(current, row.id));
      }
      void load({ quiet: true });
    }
  }

  const counts = countByTab(rows);
  const visible = filterReturns(rows, tab, rowError?.id);
  const sendingIds = sendingEmailIds(decidedAt, Date.now());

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
                  onClick={() => {
                    setRowError(null);
                    setTab(key);
                  }}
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
                      justDecided={sendingIds.includes(row.id)}
                      error={rowError?.id === row.id ? rowError.message : null}
                      actions={
                        <RefundActions
                          row={row}
                          confirming={confirming?.id === row.id ? confirming.action : null}
                          reason={confirming?.id === row.id ? confirming.reason : ""}
                          busy={saving === row.id}
                          onAsk={(action) => {
                            if (rowError?.id === row.id) setRowError(null);
                            setConfirming({ id: row.id, action, reason: "" });
                          }}
                          onReason={(reason) =>
                            setConfirming((current) => (current?.id === row.id ? { ...current, reason } : current))
                          }
                          onConfirm={(action) =>
                            void run(row, action, confirming?.id === row.id ? confirming.reason : "")
                          }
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
