# SCRUM-44, SCRUM-45, SCRUM-46: cancel, return and refund

How a customer cancels an order while it is still processing (SCRUM-44) and returns delivered
products (SCRUM-45), and how the sales manager approves the refund (SCRUM-46), explained step by
step so it can be walked through in the demo.

Course document, requirement 14: a customer can cancel an existing order only while it is
"processing". The cancelled order's payment is refunded and its products go back in stock.

## The route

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
   4. Sets the order to `cancelled` with `cancelledAt`, and every delivery to `cancelled`.
   5. `StockService.putBack` (`backend/src/stock/stock.service.ts`) adds each quantity back to its
      product and lowers popularity by the same amount, never below 0 (popularity counts the units
      of orders that were not cancelled). Products are updated in ascending id order, like checkout
      locks them.
   6. Sets the payment from `succeeded` to `refunded` (the payment is simulated). No second payment
      row and no `Refund` row are created; a `Refund` row always belongs to a return request.
   7. Saves an `order` notification for the customer and reads the customer's email address.
3. After the transaction has committed, `CustomerNoticeMailer.enqueue`
   (`backend/src/mail/customer-notice.mailer.ts`) sends "Your order RLY-... was cancelled" with the
   refunded amount, which is `Order.totalAmount` (delivery fee included). When the mail server
   accepts it, the notification's `emailedAt` is set, only if it was still empty.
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
("Cancel this order? Your payment of $X will be refunded."), and after the answer shows a toast made
only from the server's answer, then loads the list again.

### `POST /api/me/orders/:id/returns` (customers only, own orders only)

Course document, requirement 16: the customer picks already purchased products from the order
history, within 30 days of purchase and provided they were delivered, and asks for a refund.

Body: `{ "items": [{ "orderItemId": "40", "quantity": 1 }], "reason": "Too small" }`.

1. `CustomerReturnsController.request` (`backend/src/returns/customer-returns.controller.ts`):
   customers only. `CreateReturnDto` (`backend/src/returns/returns.dto.ts`) answers 400 to: no
   item, the same `orderItemId` twice, a quantity that is not a whole number of at least 1, a
   reason that is empty or longer than 1000 characters after trimming, and any unknown field.
2. `ReturnRequestsService.requestReturn` (`backend/src/returns/return-requests.service.ts`), one
   transaction:
   1. Locks the order row (the same query as above), so two requests for the same order take turns
      and the second one sees the units the first one took.
   2. 404 unless the order is the customer's; 400 for an item that is not on this order.
   3. 409 when the window has closed: `isWithinReturnWindow` (`backend/src/orders/return-window.ts`).
      Returns are open until 00:00 Istanbul of (purchase date in Istanbul + 31 days): day 30 is
      allowed, day 31 is refused. It is checked here, when the customer asks, not at approval.
   4. 409 for an item whose delivery is not `delivered`.
   5. 409 when the quantity is more than what was bought minus what is already in requests that
      were not rejected (`unitsLeftToReturn` in `backend/src/returns/return-rules.ts`).
   6. Works out the refund of each line in whole cents (`backend/src/returns/return-refund.ts`, see
      "How the refund is worked out" below) and saves the `ReturnRequest` (status `requested`,
      number `RET-...`) with one `ReturnItem` per line, each with `unitPricePaid` and
      `refundAmount`.
3. The answer is the saved request with its split: price paid × quantity, tax share and total.

A request does not change stock or popularity; nothing has come back to the store yet.

### `GET /api/me/returns` (customers only)

`ReturnRequestsService.listForCustomer`: the customer's own requests, newest first, with status,
lines and amounts. A rejected request's reason comes from its notification (see below). The answer
has `Cache-Control: private, no-store`.

### How the refund is worked out

Everything is in whole cents, so the refunds of one order can never add up to more than what was
paid for the products and their tax (`totalAmount − deliveryFee`).

1. Each line gets a share of `Order.taxAmount` with a running total over the lines sorted by id
   (`lineTaxShares`):
   `lineTax_i = round(tax × cumulativeLineCents_i / subtotalCents) − tax already given to earlier lines`.
   The shares add up to the order's tax exactly.
2. Returning `n` units of a line is worth
   `entitled(n) = n × unitPricePaidCents + round(lineTax × n / quantity)` (`entitledCents`).
3. A new request for `q` units, when `r` units of the line are already in requests that were not
   rejected: `refundAmount = entitled(r + q) − (the refundAmount of those requests)`
   (`refundCents`). However the units are split, they add up to `entitled(quantity)`.
4. The price is `OrderItem.unitPricePaid`, the price paid with the discount of that day. A discount
   that ended later does not change it. The delivery fee is never refunded on a return.

Example: 2 balls at $20.00 and a cap at $15.50 → subtotal $55.50, tax $4.44 (8%), delivery $8.00.
The balls' tax share is $3.20 and the cap's $1.24. One ball refunds $20.00 + $1.60 = $21.60.

### On the Orders page

`GET /api/me/orders` gives each line `returnableQuantity` (0 until delivered, after the deadline, or
when every unit is in a request) and `returns[]` (`toOrderHistoryItem`). The page shows "Return"
only when `returnableQuantity > 0`; the return form lists each returnable product with a checkbox
and a quantity, and a reason (`frontend/src/pages/customer/ReturnForm.tsx`). Under each product it
shows Requested, Received, Refunded $X on a date, or Rejected with the reason, and after the deadline
"Returns closed on <date>" (`frontend/src/utils/returns.ts`).

## Status diagram

```
order:     processing ──cancel──▶ cancelled
deliveries: processing ──cancel──▶ cancelled      (all of them, in the same transaction)
payment:    succeeded  ──cancel──▶ refunded
                 ✗ refused (409) once any delivery is in transit or delivered
```

## Choices and why

| Choice | Why |
| --- | --- |
| Lock the order row first | The product manager's delivery update locks the same row. A cancel and an "in transit" update of the same order take turns, so exactly one of them wins and the other gets a 409. Without the lock, a parcel could ship after the order was cancelled. |
| Email after the commit | A cancel that rolls back is never emailed. A failed email never undoes the cancel; it is logged and not retried (the Orders page already shows the new status). |
| 409 for a cancel that is not allowed | The request is valid, but the order's current state does not allow it. The message says why. |
| 404 for someone else's order | The same answer as for an unknown id, so order ids of other customers stay private. |
| Stock in ascending product id order | Checkout locks products in that order, so a cancel and a checkout never wait for each other in a circle. |
| Popularity lowered on cancel only | Popularity counts the units of orders that were not cancelled (migration `20261126194500_reset_popularity_to_sales.sql`). |
| No migration | The schema already has `orders.cancelled_at`, the `cancelled` status and the `refunded` payment status. |

## Questions a TA could ask

1. **Why can't I cancel an order that still says "processing"?** One of its items is already in
   transit. `checkCancel` in `backend/src/orders/order-cancel.rules.ts` needs every delivery to be
   processing.
2. **What if the product manager ships the order at the same moment?** Both lock the order row
   first, so one waits for the other and then sees its change. The database test "a cancel and a
   product manager's in-transit update at the same moment" in `backend/test/database.integration.mjs`
   checks that exactly one wins.
3. **How much is refunded?** `Order.totalAmount`, delivery fee included: everything the customer
   paid (`OrderCancelService.cancel`).
4. **Where does the stock go back?** `StockService.putBack` in `backend/src/stock/stock.service.ts`,
   inside the same transaction.
5. **What if the email fails?** The cancel stays. `CustomerNoticeMailer` logs it and leaves
   `emailedAt` empty; it is not retried (`backend/src/mail/customer-notice.mailer.ts`).
6. **Can a customer cancel someone else's order?** No: 404, the same as an unknown order
   (`OrderCancelService.cancel`).
7. **Does the invoice disappear?** No. It keeps the card details because the invoice reads a
   `refunded` payment too (`backend/src/invoices/invoice.mapper.ts`).
8. **How does the page know when to show the button?** From `cancellable` in `GET /api/me/orders`
   (`toOrderHistoryItem`); the page does not decide it from the status text.
