# SCRUM-44 cancel an order

How a customer cancels an order while it is still processing, explained step by step so it can be
walked through in the demo. Return requests (SCRUM-45) and refund approval (SCRUM-46) build on the
same parts.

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
      Then it reads the order's `succeeded` payments. A cancel gives back the whole order total, so
      if money was taken, it must be exactly that amount, in one payment. With two successful
      payments, or one of another amount, it answers 409 "This order cannot be cancelled online
      because its payment needs to be checked first. Please contact support." and nothing changes.
      No successful payment at all is fine (see 6).
   4. Sets the order to `cancelled` with `cancelledAt`, and every delivery to `cancelled`.
   5. `StockService.putBack` (`backend/src/stock/stock.service.ts`) adds each quantity back to its
      product and lowers popularity by the same amount, never below 0 (popularity counts the units
      of orders that were not cancelled). Products are updated in ascending id order, like checkout
      locks them.
   6. Sets the payment from `succeeded` to `refunded` (the payment is simulated). No second payment
      row and no `Refund` row are created; a `Refund` row always belongs to a return request.
      `cancelRefund` uses how many rows that update changed: one means the order total is
      refunded; none (the payment failed, is pending, was already refunded or is missing) means no
      money was taken, so the order is still cancelled but `refundedAmount` is 0 and the message
      says "Nothing was refunded because this order has no payment to refund."
   7. Saves an `order` notification for the customer and reads the customer's email address.
3. After the transaction has committed, `CustomerNoticeMailer.enqueue`
   (`backend/src/mail/customer-notice.mailer.ts`) sends "Your order RLY-... was cancelled" with the
   refunded amount, which is `Order.totalAmount` (delivery fee included), or 0 for an order with
   no succeeded payment. When the mail server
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
("Cancel this order? If you paid for it, the full amount ($X) will be refunded."; the history has
no payment field, so the question is true either way), and after the answer shows a toast made
only from the server's answer, then loads the list again. The toast mentions a refund only when
`refundedAmount` is above 0.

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
| Cancel an unpaid order without claiming a refund | Requirement 14 lets a customer cancel any processing order, so the cancel goes ahead. A refund is only claimed when a `succeeded` payment was actually set to `refunded`; otherwise `refundedAmount` is 0 and the notification and email say nothing was refunded. |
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
9. **What if the order was never paid, or its payment failed?** It is still cancelled and its stock
   goes back, but nothing is refunded: the payment update changed no row, so `cancelRefund` in
   `backend/src/orders/order-cancel.service.ts` gives 0 and the "Nothing was refunded" wording. The
   database tests "a processing order whose payment is failed/missing is cancelled without claiming
   a refund" check this.
