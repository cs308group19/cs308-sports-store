# SCRUM-44, SCRUM-45, SCRUM-46: cancel, return and refund

How a customer cancels an order while it is still processing (SCRUM-44) and returns delivered
products (SCRUM-45), and how the sales manager approves the refund (SCRUM-46), explained step by
step so it can be walked through in the demo.

Course document, requirement 14: a customer can cancel an existing order only while it is
"processing". The cancelled order's payment is refunded and its products go back in stock.

## The routes

### `POST /api/me/orders/:id/cancel` (customers only)

1. `OrderCancelController.cancel` (`backend/src/orders/order-cancel.controller.ts`). The class has
   `@Roles(UserRole.customer)`, so staff get 403 and a request without a token gets 401.
   `parseId` turns the id into a `bigint` and answers 400 to anything that is not a positive whole
   number.
2. `OrderCancelService.cancel` (`backend/src/orders/order-cancel.service.ts`) opens one transaction:
   1. Locks the order row: `SELECT status FROM public.orders WHERE id = ... FOR UPDATE`, the same
      query the product manager's delivery update uses
      (`backend/src/deliveries/deliveries.service.ts`). From here on, a delivery update of the same
      order waits for this transaction, and the other way round.
   2. Reads the order and checks that it belongs to the signed-in customer. An unknown order and
      someone else's order both answer 404 `Order not found.`, so nobody learns which order ids
      exist.
   3. Reads every delivery row of the order and asks `checkCancel`
      (`backend/src/orders/order-cancel.rules.ts`). The order and **every** delivery must be
      `processing`; otherwise 409 with a message. An order shows its least advanced delivery
      (`orderStatusFromDeliveries` in `delivery.rules.ts`), so it can still say processing while
      one item is in transit: that is why the deliveries are checked too.
      Then it reads the order's `succeeded` payments. A cancel gives back the whole order total, so
      if money was taken, it must be exactly that amount, in one payment. With two successful
      payments, or one of another amount, it answers 409 "This order cannot be cancelled online
      because its payment needs to be checked first. Please contact support." and nothing changes.
      No successful payment at all is fine (see 6).
   4. Sets the order to `cancelled` with `cancelledAt`, and every delivery to `cancelled`.
   5. `StockService.putBack` (`backend/src/stock/stock.service.ts`) adds each quantity back to its
      product and lowers popularity by the same amount, never below 0 (popularity counts the units
      of orders that were not cancelled). Products are locked and updated in ascending id order,
      like checkout locks them. A product with sizes gets each unit back in the size that was
      bought (`order_items.variant_id`), and the database trigger sets the product total to the sum
      of its sizes. An order from before the product had sizes has no recorded size: its units go
      to the middle size, so the total is right, and a product manager can move them in
      `Stock by size`.
   6. Sets the payment from `succeeded` to `refunded` (the payment is simulated). No second payment
      row and no `Refund` row are created; a `Refund` row always belongs to a return request.
      `cancelRefund` uses how many rows that update changed: one means the order total is
      refunded; none (the payment failed, is pending, was already refunded or is missing) means no
      money was taken, so the order is still cancelled but `refundedAmount` is 0 and the
      notification says "Nothing was refunded because this order has no payment to refund."
   7. Saves an `order` notification for the customer and reads the customer's email address and
      name. For the email it also reads, without changing them, the order's subtotal, delivery fee
      and tax, each line's product name and line total, and the card brand and last 4 digits of
      the payment this cancel refunded (`refundedPayment`, never an older failed attempt). It also
      notes whether money was ever taken (`paymentTaken`: this cancel refunded a payment, or one
      was already refunded). These are kept as plain data.
3. After the transaction has committed, `CustomerNoticeMailer.enqueue`
   (`backend/src/mail/customer-notice.mailer.ts`) builds and sends "Your RALLY order RLY-... has
   been cancelled" (see "Emails" below) with the refunded amount, which is `Order.totalAmount`
   (delivery fee included), or without any refund for an order with no succeeded payment
   (`refunded: false` in the email data). When the mail server accepts it, the notification's
   `emailedAt` is set, only if it was still empty.
4. The answer: `{ id, orderNumber, status: "cancelled", cancelledAt, refundedAmount, paymentStatus }`.

The invoice is kept. `toInvoiceResponse` (`backend/src/invoices/invoice.mapper.ts`) and the staff
invoice list (`InvoicesService.listForManagers`) read a payment that is `succeeded` or `refunded`,
so a cancelled order's invoice still shows the card it was paid with and still lists for staff.

### `GET /api/me/orders` (changed)

`toOrderHistoryItem` (`backend/src/orders/order-history.mapper.ts`) adds:

- `cancellable`: the same `checkCancel` over the order and all its delivery rows;
- `returnDeadline`: 00:00 Istanbul on day 31 after the purchase date
  (`returnDeadline` in `backend/src/orders/return-window.ts`);
- on each line, `returnableQuantity` and `returns[]`, filled in by SCRUM-45.

The Orders page (`frontend/src/pages/customer/Orders.tsx`) shows "Cancel order" only when
`cancellable` is true (`canCancel` in `frontend/src/utils/orderActions.ts`), asks on the page
("Cancel this order? If you paid for it, the full amount ($X) will be refunded."; the history has
no payment field, so the question is true either way), and after the answer shows a toast made
only from the server's answer, then loads the list again. The toast mentions a refund only when
`refundedAmount` is above 0. A cancelled order shows no Cancel, Return or Write a review button
(`canCancel`, `canReturn`, `canReview`).

- The focus starts on "Keep order", so Enter right after the click changes nothing.
- A failed cancel keeps its reason under the order's buttons (`OrderActionError`) until the next
  Cancel order or Return click on that order, or until the page is left; the toast shows too.
- A "Processing" order that is not `cancellable` says "This order can no longer be cancelled
  because an item has already shipped." (`cancelBlockedText`), unless a cancel error is showing,
  which then is the only message.
- A line that has arrived while the rest of the order is still on its way shows a small
  "Delivered" label (`deliveredBeforeOrder`).

### `POST /api/me/orders/:id/returns` (customers only, own orders only)

Course document, requirement 16: the customer picks already purchased products from the order
history, within 30 days of purchase and provided they were delivered, and asks for a refund.

Body: `{ "items": [{ "orderItemId": "40", "quantity": 1 }], "reason": "Too small" }`.

1. `CustomerReturnsController.request` (`backend/src/returns/customer-returns.controller.ts`):
   customers only. `CreateReturnDto` (`backend/src/returns/returns.dto.ts`) answers 400 to: no
   item, the same `orderItemId` twice, a quantity that is not a whole number of at least 1, a
   reason that is empty or longer than 1000 characters after trimming, a reason with a hidden null
   character (PostgreSQL refuses it, so it would otherwise be a 500), and any unknown field.
2. `ReturnRequestsService.requestReturn` (`backend/src/returns/return-requests.service.ts`), one
   transaction:
   1. Locks the order row (the same query as above), so two requests for the same order take turns
      and the second one sees the units the first one took.
   2. 404 unless the order is the customer's. Then 409 "This order was cancelled, so it cannot be
      returned." for a cancelled order, read from the order lock, before any other check (it used
      to say "has not been delivered yet"). Then 400 for an item that is not on this order.
   3. 409 when the window has closed: `isWithinReturnWindow` (`backend/src/orders/return-window.ts`).
      Returns are open until 00:00 Istanbul of (purchase date in Istanbul + 31 days): day 30 is
      allowed, day 31 is refused. It is checked here, when the customer asks, not at approval.
   4. 409 for an item whose delivery is not `delivered`.
   5. 409 when the quantity is more than what was bought minus what is already in requests that
      were not rejected (`unitsLeftToReturn` in `backend/src/returns/return-rules.ts`).
   6. Works out the refund of each line in whole cents (`backend/src/returns/return-refund.ts`, see
      "How the refund is worked out" below).
   7. Last, 409 "This order has no successful payment, so it cannot be returned for a refund." when
      the order has no `payments` row with status `succeeded` (`findSuccessfulPayment` in
      `backend/src/returns/successful-payment.ts`). Nothing is created.
   8. Saves the `ReturnRequest` (status `requested`,
      number `RET-...`) with one `ReturnItem` per line, each with `unitPricePaid` and
      `refundAmount`.
3. The answer is the saved request with its split: price paid × quantity, tax share and total.

A request does not change stock or popularity; nothing has come back to the store yet.

### `GET /api/me/returns` (customers only)

`ReturnRequestsService.listForCustomer`: the customer's own requests, newest first, with status,
lines and amounts. A rejected request's reason comes from its notification (see below). The answer
has `Cache-Control: private, no-store`.

### How the refund is worked out

Everything is in whole cents, so the refunds of one order can never add up to more than what the
products and their tax cost on that order (`totalAmount − deliveryFee`). Whether that money was
really taken is checked when the refund is approved (step 3 of the approval below).

1. Each line gets a share of `Order.taxAmount` with a running total over the lines sorted by id
   (`lineTaxShares`):
   `lineTax_i = round(tax × cumulativeLineCents_i / subtotalCents) − tax already given to earlier lines`.
   The shares add up to the order's tax exactly.
2. Returning `n` units of a line is worth
   `entitled(n) = n × unitPricePaidCents + round(lineTax × n / quantity)` (`entitledCents`).
3. A new request for `q` units, when `r` units of the line are already in requests that were not
   rejected and those requests refund `R` (`refundCents`):
   `taxHeld = R − r × unitPricePaidCents` (the tax those requests already hold), then
   `tax = min(max(round(lineTax × (r + q) / quantity) − taxHeld, 0), lineTax − taxHeld)` and
   `refundAmount = q × unitPricePaidCents + tax`.
   Without rejections this is exactly `entitled(r + q) − R`, so the units add up to
   `entitled(quantity)` however they are split.

   **Why the clamp.** A rejection can leave the remaining requests holding a cent more tax than
   their units are entitled to. Example: 7 units at $2.17 with 1 cent of line tax. Request 2 units
   (tax 0), request 2 more (tax 1 cent), reject the first, then request 1 unit: without the clamp
   its tax would be −1 cent and the pages would print "tax −$0.01". With it, the tax part is never
   below 0 and never more than the tax still left (`lineTax − taxHeld`). So a line never refunds
   more than its total plus its tax, and once every unit is in a request that was not rejected,
   the line refunds exactly that. A seeded random test in `return-refund.spec.ts` checks these
   three rules over thousands of mixes of requests and rejections.
4. The price is `OrderItem.unitPricePaid`, the price paid with the discount of that day. A discount
   that ended later does not change it. The delivery fee is never refunded on a return.

Example: 2 balls at $20.00 and a cap at $15.50 → subtotal $55.50, tax $4.44 (8%), delivery $8.00.
The balls' tax share is $3.20 and the cap's $1.24. One ball refunds $20.00 + $1.60 = $21.60.

### On the Orders page

`GET /api/me/orders` gives each line `returnableQuantity` (0 until delivered, after the deadline, or
when every unit is in a request) and `returns[]` (`toOrderHistoryItem`). The page shows "Return"
only when `returnableQuantity > 0`; the return form lists each returnable product with a checkbox
and a quantity, and a reason (`frontend/src/pages/customer/ReturnForm.tsx`). Under each product it
shows one block per return (see "Customer pages" below), and after the deadline "Returns closed on
<date>" (`frontend/src/utils/returns.ts`). The date is the last day a return was allowed: the
deadline is midnight at the start of the next day, so an order whose last day was 31 December says
"Returns closed on December 31".

### Customer pages

One table of words, `RETURN_WORDING` in `frontend/src/utils/returns.ts`, is used on every customer
page:

| status | badge | line under it |
| --- | --- | --- |
| requested | Return pending | Send the item back to RALLY. The refund is reviewed once the store receives it. |
| received | Return received | The store has it. The refund is being reviewed |
| refunded | Refunded | $59.40 refunded on December 19, 2026 |
| rejected | Return rejected | "Reason from the store: <reason>", or "The store could not accept this return." |

- On My returns, a refunded or rejected card also says "We emailed the details to you." once the
  email was accepted by the mail server (`returnEmailNote`). `GET /api/me/returns` sends
  `emailSentAt` for that, with the same rule as the staff list (`decisionEmailSentAt` in
  `backend/src/returns/returns.mapper.ts`: the refund's `notifiedAt`, or the rejection
  notification's `emailedAt`). The bell is not used for this.
- The return form says "Refunds are the price you paid plus its share of the tax; delivery is not
  refunded. The sales manager decides once the store has the items back and the whole order is
  delivered." When it opens it scrolls into view and its heading takes the focus.
- A failed cancel or return says "Could not cancel the order. Please try again." or "Could not send
  the return request. Please try again." when the server gave no reason (`orderErrorMessage(error,
  fallback)`); a 409 shows the server's own reason.
- My orders has a "My returns" pill next to "Continue shopping".

- **My orders** (`LineReturns` in `frontend/src/pages/customer/Orders.tsx`): under each product, a
  badge, the line, "Refund for this item: $59.40" (not for a rejected return) and small muted text
  "1 item · includes $4.40 tax · Ref. RET-...". The amounts are this line's part of the return
  (`OrderHistoryReturn`). The order card says "1 return in progress" under its status
  (`returnsInProgress` counts distinct return ids, so one return covering two lines counts once).
  After "Request return" the toast says "Return requested. If the store accepts it, $59.40 goes back
  to your card." It promises nothing, because the sales manager can still reject the return.
- **Badges** reuse the colours of the staff status pills (`.status` + `returnStatusClass`), with a
  `return-badge` class for the 12px size and a darker green (the pill's green is 4.25:1 on its
  background, under the 4.5:1 minimum). The status is always written out, never colour alone.
- **My returns** (`frontend/src/pages/customer/Returns.tsx`, account menu → My returns): every
  return of the customer from `GET /api/me/returns`, newest first, as a card with the badge, the
  line, each product with "× quantity" and "Paid $55.00 each", "Refund total" with its tax,
  "Requested <date>", the customer's reason, the order number (a button to My orders) and the
  reference. No backend change was needed.
- **Addresses.** My orders is `/orders` and My returns is `/returns` (`ownPath` and `pageOf` in
  `frontend/src/app/navigation.ts`), like `/notifications`: a reload stays on the page, Back and
  Forward work, and a guest who opens the address signs in and comes back.
- **Live refresh.** Both pages reload every 10 seconds, only while the tab is visible, as long as
  something can still change without the customer doing anything: an order processing or in
  transit, or a return requested or received (`ordersNeedRefresh` in `watchOrderHistory.ts`,
  `returnsNeedRefresh` in `utils/returns.ts`; both use `watchList.ts`). After the customer cancels or
  asks for a return, the page reloads at once and starts refreshing again if needed, so an approval
  appears within about 10 seconds without a refresh.

### `GET /api/staff/returns?status=` (sales manager only)

Course document, requirement 16: the sales manager evaluates the requests. No token → 401;
customer, product manager and support agent → 403 (`@Roles(UserRole.sales_manager)` on
`StaffReturnsController`, `backend/src/returns/staff-returns.controller.ts`).

`RefundApprovalService.list` (`backend/src/returns/refund-approval.service.ts`): newest first,
optionally one status (`requested`, `received`, `refunded`, `rejected`; anything else is 400). Each
request has the customer's name and email, the order number, the lines with the price paid, the
quantities and the split, the days since purchase (`daysSincePurchase`), who approved or rejected
it, and `emailSentAt`. The answer has `Cache-Control: private, no-store`, and reading never writes.

### `POST /api/staff/returns/:id/received` (sales manager only)

`RefundApprovalService.markReceived` (no transaction):

1. Reads the request's `orderId` and `status`: 404 for an unknown id, 409 with the reason when
   `checkStaffAction` (`backend/src/returns/return-rules.ts`) refuses, as before.
2. Only for a `requested` return: 409 "This order has no successful payment, so it cannot be
   refunded." when the order has no `succeeded` payment.
3. One `updateMany` that changes the request only if it is still `requested`. If nothing changed,
   `refuse` answers 404 or 409 with the reason.

### `POST /api/staff/returns/:id/approve` (sales manager only)

`RefundApprovalService.approve`, one transaction:

1. Finds the request (404 if unknown) and locks its order row with the same query as a cancel, so it
   takes turns with a new return request of the same order.
2. 409 unless the request is `received` (`checkStaffAction`): it cannot be approved before the
   product is back, and never twice.
3. 409 "Order RLY-... is not fully delivered yet. Approve this refund once the whole order is
   delivered." when the status read by the order lock is not `delivered` (see "Why a refund waits
   for the whole order" below). The return stays `received`; nothing else changes.
   Then 409 "This order has no successful payment, so it cannot be refunded." when the order has
   no `succeeded` payment. That succeeded payment is the one the `Refund` row points to, and its
   card is shown in the email.
   Last, `checkRefundFitsPayment` (`backend/src/returns/successful-payment.ts`) answers 409 when
   the order has more than one `succeeded` payment, or when all refunds of the order together, this
   one included, would be more than that payment took. It runs under the order lock and before the
   first write, so two approvals at the same moment cannot go over the limit together.
4. Moves it to `refunded` (only if it is still `received`, so a rejection at the same moment cannot
   also go through) and sets `resolvedBy` and `resolvedAt`.
5. Puts every returned unit back in stock, in the size that was bought, with the same rules as a
   cancel (`StockService.putBack` with `lowerPopularity: false`), for the lines whose
   `stockRestored` is still false. Then it sets `stockRestored` and `stockRestoredAt`. Popularity
   stays: the product was still sold.
6. Creates the `Refund` row: `amount` = the sum of the lines' `refundAmount`, `approvedBy`, the
   the order's succeeded payment and the default status.
7. Sets the payment to `refunded` only when, for every line of the order, the units in refunded
   requests equal the units bought (`refundPaymentIfEverythingReturned`). A partly returned order
   keeps `succeeded`. The order itself stays `delivered`.
8. Creates a `refund` notification with the amount and the split (`approvalText` in
   `backend/src/returns/return-notices.ts`), and reads the customer's name and the card of the
   order's payment for the email.

After the commit, `CustomerNoticeMailer` builds and sends the refund email ("Your refund for
return RET-... has been approved") with the same amounts, then sets `Refund.notifiedAt`.

#### Why only paid orders are refunded, and why reject stays possible

Requirement 16 says the purchase price "will be refunded to the customer's credit card or
account": a refund gives back money that was taken. A successful payment is a `payments` row of
the order with status `succeeded`. `payments.order_id` is not unique, so the code always looks for
a `succeeded` row (`findSuccessfulPayment`), never the first row of any status.

- Asking for a return, receiving it and approving it all answer 409 when the order has no
  successful payment, before anything is written. The existing answers (404, the status rules, not
  fully delivered) still come first.
- Rejecting stays allowed whatever the payment is. It never puts stock back and never creates a
  `Refund` row, and it is the only way to close a request whose payment later turned out to be
  missing or failed. Without it such a request would stay open for ever.
- The one payment must also cover the refunds. Our checkout writes one payment of the full order
  total, so a second successful payment, or one that is smaller than the refunds, means something
  went wrong with the payment itself. The store cannot know which payment to give back, or would
  give back money it never got. So approving answers 409 and nothing changes until somebody has
  checked the payment.
- Partial refunds keep working: the payment becomes `refunded` only inside the approval of the
  last unit of the order, so the second and third returns of the same order still find their
  `succeeded` payment.
- The customer's Return button can still show on such an order (the order history has no payment
  field). The 409 message then explains why the return is refused.

#### Why a refund waits for the whole order

Course document, requirement 14: an order "can only be cancelled if it is in 'processing' status;
similarly, it can only be refunded if it is in 'delivered' status." Requirement 16 lets the
customer select "an already purchased product ... provided the product has been delivered". An
order shows its least advanced delivery, so with one item delivered and another still on its way
the order is still `processing`. Both rules are kept:

- the customer may already **ask** to return the delivered item, and the store may **receive** it;
- the **refund** is approved only once the whole order is `delivered`.

`GET /api/staff/returns` and `GET /api/me/returns` send `orderStatus` with each return, so the
pages can show this before anyone clicks: Refund requests says "Waiting for the rest of the order to
be delivered" and disables Approve refund (`approveBlocked` in `frontend/src/utils/refunds.ts`;
Reject stays possible), and the customer's My orders and My returns say "The store has it. The
refund can be reviewed once the rest of your order is delivered." (`returnLineText` in
`frontend/src/utils/returns.ts`).

### `POST /api/staff/returns/:id/reject` (sales manager only)

Body: `{ "reason": "The ball was used." }` (trimmed, 1 to 1000 characters, `RejectReturnDto`).

`RefundApprovalService.reject`, one transaction: 404 if unknown, then the same order lock as
approve, then the request's status is read again under that lock. 409 unless `requested` or
`received`, then `rejected` with `resolvedBy` and `resolvedAt`, and a `refund` notification titled
"Return RET-... rejected" whose body is the reason. There is no column for the reason, so this
notification is where it is kept; the customer's pages and the staff list read it from there. After
the commit the reason is emailed ("Update on your return request RET-...") and the
notification's `emailedAt` is set.

### On the Refund requests page

`frontend/src/pages/sales-manager/Refunds.tsx`, in the sales manager area, with the look of Prices &
discounts: tabs by status, one row per request with the customer, the order and its days since
purchase, each product with "Price paid", the amounts, who approved or rejected it and "Email sent
<time>" or "Email not sent". The buttons come from the status only (`refundActions` in
`frontend/src/utils/refunds.ts`): Mark received, Approve refund, Reject with a reason field. Each
asks on the page first; the toast says only what the server answered, a 409 shows the server's
message, and the list is loaded again after every action.

- The Refund cell shows the amount, and below it in small muted text the split
  ("$110.00 + $8.80 tax"). It has its own class, `refund-total-cell`: the old class
  `refund-amount` also matched an older global flex rule that pushed the two together.
- The email goes out just after the server answers, so the answer never has `emailSentAt` yet.
  Right after an approve or reject the row says "Sending email…" (`emailLine(row, justDecided)`)
  for up to 30 seconds, each row on its own clock (`sendingEmailIds`). The page looks again after
  2, 5, 10 and 20 seconds and at 30 seconds, then shows "Email sent <time>", or "Email not sent"
  if it really failed.
- After an approve or reject the page switches to the tab of the new status (`tabAfterAction`;
  All stays All), so the row stays in view with "Sending email…". "Mark received" keeps the tab.
- A failed action's reason stays in its row (`RefundRow`'s `error`) until the next action on that
  row or a tab click, and that row stays listed even if a reload moved it to another tab. The toast
  shows too, and long messages stay longer (`Math.max(2500, length × 60)` ms in `App.tsx`).
- Every confirm box opens with the focus on Keep, the safe answer.
- The page reloads quietly every 10 seconds while the tab is visible, so a customer's new return
  appears without a refresh. It never reloads while a confirm box is open or a save is running
  (`quietReloadAllowed` in `frontend/src/utils/refunds.ts`), a failed quiet reload keeps the rows
  on screen, and the selected tab stays.
- **Older data never overwrites newer data.** The quiet reload, the email check and the reload
  after an action can be in flight together, and their answers can arrive in any order.
  `createNewestLoader` (`frontend/src/utils/newestLoad.ts`, the same idea as `loadVersion` in
  `Deliveries.tsx`) numbers each load and uses an answer, or shows an error, only if it belongs to
  the newest load and the same account is still signed in. A quiet reload never starts while a
  full load still shows the skeleton. `fetchStaffReturns` also checks the account after the answer
  (`assertCurrentApiUser`), like `fetchOrderHistory` and `listMyReturns`.

### Emails

The cancel, refund and rejection emails look like a large store's order emails: black on white,
plenty of white space, no colours, images or buttons. Top to bottom: the RALLY wordmark, a small
heading in capitals (ORDER CANCELLED, REFUND APPROVED, RETURN REJECTED), the order or return number,
"Hello Jamie," with one or two sentences, a muted note, a REFUND block (card, date, total), a
BREAKDOWN block (each product, delivery, tax, total) or a REASON block, "Thank you, RALLY", and a
small footer with links to My orders, My returns and Help.

- **Built after the commit.** Inside the transaction the services only collect plain data (names,
  amounts as decimal text, dates), plus the read-only fields listed above. `CustomerNoticeMailer`
  builds subject, text and HTML from it after the commit (`customerEmail` in
  `backend/src/mail/customer-emails.ts`), inside a try/catch. If building fails, it logs a warning
  without personal data and sends nothing; the cancel or refund stays done
  (`order-cancel.service.spec.ts`: "stays cancelled when the email cannot be built").
- **One layout.** `backend/src/mail/email-layout.ts` builds every one of these emails from the same
  parts: tables for the layout, inline styles only, 560px wide at most so it fits a phone,
  Helvetica/Arial, 14px text and at least 12px small print, light mode only.
- **Text and HTML.** Every email has both. The text part has the same order, headings in capitals,
  one "Label: value" per line, full links and no line over 78 characters, so it reads well in any
  mail app (Mailpit's Text tab shows it).
- **Escaping.** Names, product names and the rejection reason come from data, so `escapeHtml`
  turns `& < > " '` into entities. A reason like `<script>` shows as text and never runs.
- **The amounts do not change.** A cancel shows `Order.totalAmount`; the rows (products, delivery,
  tax) add up to it. A refund shows the same cents as the `Refund` row: price paid × quantity per
  product, the tax shares, and their sum. A cancel that refunded no payment (`refunded: false`: no
  payment, not paid, or already refunded) says only "Nothing was shipped." and has no REFUND
  block, so it never promises money. When no money was ever taken (`paymentTaken: false`), the
  block is titled ORDER SUMMARY instead of BREAKDOWN and its small print says "No payment was
  taken for this order. *Taxes included". An order whose payment was already refunded keeps the
  BREAKDOWN.
- **Why the notifications kept their text.** The in-app notification bodies (`cancelEmailText`,
  `approvalText`, and the raw reason for a rejection) are unchanged. The rejection reason is found
  again by its notification's exact title (`rejectionTitle`), and the staff page and the customer
  pages read it from there, so changing those texts would lose the reason.
- The customer's full name is sent as the recipient name. Dates are written in Istanbul time, like
  the invoices.

### Invoice page and the assistant

- The customer's invoice page (`frontend/src/pages/customer/Invoice.tsx`, `InvoiceStatus`) shows
  a red CANCELLED pill next to PAID for a cancelled order, and "This order was cancelled and
  refunded." when it was paid, or "This order was cancelled. No payment was taken." when it was
  not. For a cancelled order the top of the page says "Order cancelled / Your order was cancelled"
  (`InvoiceHeading`) instead of "Order confirmed / Thanks, Jamie!", the total is labelled TOTAL
  instead of TOTAL PAID when nothing was paid, and "Returns accepted within 30 days" is left out.
  The checkout step bar in the top bar stays, because `Header.tsx` is shared by every page.
- The invoice PDF (`backend/src/invoices/invoice.pdf.ts`; download, staff download and the resent
  invoice email) does the same for a cancelled order: PAID stays when it was paid, a red CANCELLED
  badge is drawn to its left with the same sentence under them, the total says TOTAL when nothing
  was paid, and the returns line is left out. A paid order that was not cancelled looks exactly as
  before. The invoice email's own text changes too (SCRUM-158): for a cancelled order the subject
  ends with "(order cancelled)" and the text says the order was cancelled, without the payment and
  returns lines. The email of an order that was not cancelled stays the same.
- Rally, the shopping assistant (`backend/src/assistant/assistant.tools.ts`), now gets each
  ordered product's returns as `returns: [{ status, refundAmount }]` from the same order history,
  so it can answer "where is my refund?". Each product also has `lastReturnDay` (the Istanbul date
  before `returnDeadline`; left out for a cancelled order, which cannot be returned) and
  `returnableQuantity`, and `orderedOn` is the Istanbul date. Each order has `cancellable`, the
  same rule as the Cancel order button on My orders (processing and nothing shipped). Its store
  information has `cancellation` (only while processing and nothing has shipped; a paid order is
  refunded in full) and `returns.refund` (price paid with the discount plus its tax share, to the
  card; no delivery fee). The system prompt tells it to use the shop's status words (Return
  pending, Return received, Refunded, Return rejected), to say an order can be cancelled only when
  `my_orders` says `cancellable: true` and that the shopper does it from My orders, and to give the
  contact details only for a refund problem the tools cannot explain.

### Revenue report

Not changed. Cancelled orders drop out of the revenue report (`sales-analytics.service.ts` excludes
status `cancelled`); refunds stay in the original sale totals.

**TA: "Why does the revenue still include a refunded sale?"** The report counts sales on the day
they were booked: checkout books the order, its lines and the payment together, and the report adds
up `order_items.line_total` of every order that was not cancelled. A cancel undoes the whole sale
before anything ships, so the order is left out. A return is a later, separate event: the sale
happened, the product was delivered, and the refund is recorded in its own `refunds` row on the
day it was approved. Keeping the booked sale unchanged means a past day's revenue never changes
after the fact, and the refunds can be shown or subtracted separately (the `refunds` table has the
amount and the date).

**TA: "After a rejection, can the customer ask for the same units again?"** Yes, while the 30-day
window is open. A rejected request no longer holds its units: `unitsLeftToReturn`
(`backend/src/returns/return-rules.ts`) counts only requests that were not rejected. A rejection
is about that request (for example the product came back worn); it should not take away the
customer's right to return the product within the window, and the sales manager can reject again.
The refund of a new request is worked out the same way, so all refunds of a line still add up to
at most what was paid for it.

### The notification bell

**TA: "Why doesn't the bell show the refund?"** The bell in the top bar is the wishlist discount
list (`/notifications`, discount notifications only), not a general inbox. The customer is told
about a cancel, a refund or a rejection by email, and sees the status on My orders and My returns,
which refresh by themselves. The cancel and refund notifications are still saved in the database:
the staff page reads the email time and the rejection reason from them.

## Lock order: the order row first, everywhere

Every write on an order or a return locks the `orders` row first, then `products` rows in ascending
id: cancel, return request, refund approve, refund reject and review submit. Two transactions that
take locks in the same order can only wait for each other, never in a circle, so PostgreSQL never
has to stop one with "deadlock detected" (a 500 for the user).

Two deadlocks were found and fixed this way:

- **Approve and reject of the same return at the same moment.** Approve locked the order row, then
  changed the return. Reject changed the return first, then saved its notification, whose
  `order_id` needs a share lock on the same order row. Each waited for the other. Now reject takes
  the same order lock first and reads the status again under it, so the second one sees the first
  one's change and answers 409.
- **Approve and a customer's first review of the same product at the same moment.** Posting a
  review locked the product, then saved the review, whose `order_id` needs a share lock on the
  order row. Approve locks the order, then the product (to put the stock back). Now
  `ReviewsService.submit` takes `FOR KEY SHARE` on the order row before the product lock. That
  lock still lets other reviews and reads go on; it only waits while a cancel, a return, a refund
  or a delivery update of the same order holds its `FOR UPDATE` lock.

As a safety net, the transactions of cancel, return request, approve and reject run through
`answerWriteConflictWith409` (`backend/src/common/write-conflict.ts`). If PostgreSQL still stops one
with a deadlock or a serialization failure (Prisma `P2034`, database code `40P01` or `40001`), the
user gets 409 "This was changed by someone else at the same moment. Refresh and try again." instead
of a 500. A timeout (`P2028`), a database that is down and every other error pass through
unchanged. The database tests "two managers approve and reject the same received return at the
same moment" and "approving a return and the first review of the same product at the same moment"
run each race 5 times.

## Status diagram

```
order:      processing ──cancel──▶ cancelled
deliveries: processing ──cancel──▶ cancelled      (all of them, in the same transaction)
payment:    succeeded  ──cancel──▶ refunded
                 ✗ refused (409) once any delivery is in transit or delivered

return request:
  requested ──Mark received──▶ received ──Approve refund──▶ refunded
      │                            │
      └────────── Reject ──────────┴──────────▶ rejected

  Every other move is 409. `approved` exists in the database enum but is never stored: approving
  refunds in the same step. The order stays `delivered`; the payment becomes `refunded` only when
  every unit of the order has been refunded.
```

## Choices and why

| Choice | Why |
| --- | --- |
| Lock the order row first | The product manager's delivery update locks the same row. A cancel and an "in transit" update of the same order take turns, so exactly one of them wins and the other gets a 409. Two return requests, or a request and an approval, of the same order also take turns, so units are never returned twice. |
| Email after the commit | A cancel, approval or rejection that rolls back is never emailed. A failed email never undoes anything; it is logged and not retried (the pages already show the new status, and the staff page shows "Email not sent"). |
| 409 for a move that is not allowed | The request is valid, but the order's or the return's current state does not allow it. The message says why. |
| 404 for someone else's order | The same answer as for an unknown id, so order ids of other customers stay private. |
| Return and refund only a paid order, but allow reject | A refund gives back money that was taken (requirement 16), so a request, a receipt and an approval need a `succeeded` payment. Reject never restocks or refunds and is the only way to close such a request, so it stays allowed. |
| Refuse when the payment does not match the order | A cancel gives back the whole total, so if money was taken it must be one `succeeded` payment of exactly that amount. A refund gives back a part, so all refunds of the order together must fit in the one `succeeded` payment. Otherwise it is 409 and nothing changes: the store would give back money it never took, or mark two payments refunded for one refund. |
| Refund only a delivered order | Requirement 14 says an order can only be refunded once it is delivered. Requirement 16 still lets the customer ask to return a delivered item while another item of the same order is on its way, so the request and the receipt are allowed and only the approval waits. |
| Tax split with a running total | Each line's share of the order's tax is rounded on the running total, so the shares add up to the tax exactly and all refunds of an order are at most `totalAmount − deliveryFee`, to the cent. |
| Price paid, not today's price | `OrderItem.unitPricePaid` already has the discount of the day of purchase; requirement 16 says the refund is the price at the time of purchase. |
| Sales manager only | Requirement 16 names the sales manager for evaluating returns and authorizing refunds, so no product manager or support agent route. |
| Stock in ascending product id order | Checkout locks products in that order, so a cancel or approval and a checkout never wait for each other in a circle. |
| Popularity lowered on cancel only | Popularity counts the units of orders that were not cancelled (migration `20261126194500_reset_popularity_to_sales.sql`). A returned product was still sold. |
| Cancel an unpaid order without claiming a refund | Requirement 14 lets a customer cancel any processing order, so the cancel goes ahead. A refund is only claimed when a `succeeded` payment was actually set to `refunded`; otherwise `refundedAmount` is 0, the notification says nothing was refunded and the email has no REFUND block. |
| No migration | The schema already has `orders.cancelled_at`, the return, return item and refund tables and their statuses. The rejection reason is the body of the rejection notification. |

## Questions a TA could ask

1. **Why can't I cancel an order that still says "processing"?** One of its items is already in
   transit. `checkCancel` in `backend/src/orders/order-cancel.rules.ts` needs every delivery to be
   processing.
2. **What if the product manager ships the order at the same moment as a cancel?** Both lock the
   order row first, so one waits for the other and then sees its change. The database test "a cancel
   and a product manager's in-transit update at the same moment" in
   `backend/test/database.integration.mjs` checks that exactly one wins.
3. **How much is refunded on a cancel, and on a return?** A cancel refunds `Order.totalAmount`,
   delivery fee included (`OrderCancelService.cancel`). A return refunds the price paid × quantity
   plus that line's tax share, never the delivery fee (`refundCents` in
   `backend/src/returns/return-refund.ts`).
4. **When exactly does the 30-day window close?** At 00:00 Istanbul time on the 31st day after the
   Istanbul purchase date (`returnDeadline` in `backend/src/orders/return-window.ts`); the tests use
   a fixed `now` for day 30 and day 31 (`return-requests.service.spec.ts`).
5. **What if two return requests for the same order arrive together?** The order row lock makes them
   take turns; the second sees the units the first took. The database test "return requests for the
   same order at the same moment never return more than was bought" checks it.
6. **Can a refund be approved twice, or before the product is back?** No: `checkStaffAction` in
   `backend/src/returns/return-rules.ts` allows approve only from `received`, and the status update
   is conditional on `received`. `stockRestored` makes sure the stock comes back once
   (`refund-approval.service.spec.ts`).
7. **If the discount ended before the return, what price is refunded?** The price paid,
   `OrderItem.unitPricePaid`, copied to `ReturnItem.unitPricePaid`. The database test "a product
   bought at a discount is refunded at the price paid after the discount ended" checks it.
8. **What if the email fails?** Nothing is undone. `CustomerNoticeMailer`
   (`backend/src/mail/customer-notice.mailer.ts`) logs it and leaves `emailedAt` / `notifiedAt`
   empty; it is not retried, and the Refund requests page shows "Email not sent".
9. **What if the order was never paid, or its payment failed, and the customer cancels?** It is
   still cancelled and its stock goes back, but nothing is refunded: the payment update changed no
   row, so `cancelRefund` in `backend/src/orders/order-cancel.service.ts` gives 0 and the "Nothing
   was refunded" notification, and the email has no REFUND block. The database tests "a processing
   order whose payment is failed/missing is cancelled without claiming a refund" check this.
10. **One item is delivered and the other is still on its way. Can the customer return the
   delivered one?** Yes, they can ask and the store can receive it, but Approve refund answers 409
   until the whole order is delivered (requirement 14). The database test "a returned item of a
   partly delivered order is refunded only once the whole order is delivered" walks through it.
11. **What if the payment of a delivered order failed or is missing?** The customer cannot ask
   for a return and the sales manager cannot receive or approve one: each answers 409 "This order
   has no successful payment...", and nothing is written (`findSuccessfulPayment` in
   `backend/src/returns/successful-payment.ts`). The manager can still reject the request, which
   never refunds or restocks.
12. **Why can the manager reject such a request but not approve it?** Approving refunds money and
   puts stock back; rejecting does neither. Rejecting is the only way to close a request whose order
   turned out to have no successful payment.
13. **The Refund requests page reloads every 10 seconds. What if an old reload answers after a
   newer one?** Its answer is dropped: `createNewestLoader` in `frontend/src/utils/newestLoad.ts`
   keeps only the newest load's answer, for the account that is still signed in
   (`newestLoad.test.ts` resolves two loads in the wrong order).
14. **What if two managers approve and reject the same return at once?** Both lock the order row
   first, so they take turns. The first one wins; the second reads the new status under the lock
   and gets 409 ("This return was already refunded..." or "This return was rejected..."). The data
   always match the winner: refunded with one `Refund` row and the stock back once, or rejected
   with no `Refund` row and no stock change. See "Lock order" above and the database test "two
   managers approve and reject the same received return at the same moment".
15. **What if the card was charged another amount than the order total, or twice?** Our checkout
   never does that: it writes one payment of the full total together with the order. If such rows
   exist anyway, the customer's cancel answers 409, because a cancel gives back the whole total.
   The manager's approval answers 409 when there are two successful payments, or when the refunds
   of the order together would be more than the one payment took. After a 409 the order, the
   return, the stock, the payments and the notifications are as they were, and the manager can
   still reject the return. The database tests "a processing order whose payment was ... is not
   cancelled until the payment is corrected", "a received return whose payment was ... is not
   refunded until the payment is corrected" and "two returns of one order approved at the same
   moment never refund more than the payment took" check this.
