# SCRUM-138 manual sales walkthrough

Run this walkthrough on a disposable local store with local test sign-in and a mail sink. Use separate sessions for two synthetic customers, A and B, and a synthetic sales manager. Seed an active product with a $100 list price, $40 unit cost, zero discount, and at least two units in stock. Start with empty carts and discount notification lists. Record the sales manager’s **Overview** totals for the Istanbul date of the walkthrough.

1. Sign in as A and use **Save to wishlist**, the heart on the product page. Sign in as B and leave the product out of B’s wishlist.
2. Sign in as the sales manager, open **Pricing**, select the product, and use **Apply** to set a 20% discount. Check that the sale price is $80. Open A’s **Discount notifications** through the bell and check for one notice showing $80. Check that B’s notification list is empty.
3. Select the same product and apply 20% again. Verify that the manager’s toast reads “Discount saved.” Reload A’s and B’s notification lists. A should still have the same single notice, and B’s list should remain empty.
4. As A, put two units in the cart and check out with the local mock payment. Check for a $160 discounted subtotal, $12.80 tax, free delivery and **Place order · $172.80**. After placing the order, use **View invoice** on the order and then **Download PDF**. Verify the tax and total in both views.
5. As the sales manager, refresh **Overview** for the same date. Check the chart and the daily amounts table against the starting totals. The sale should add $160 revenue, $80 cost and $80 profit.
6. In **Pricing**, change the list price to $125, leave the 20% discount in place, and click the product row’s **Save** button. Verify that the catalogue shows $100 and that refreshing the report leaves the recorded sale amounts unchanged. Reopen A’s invoice and download its PDF again. The tax should remain $12.80 and the total should remain $172.80.

Use a local API harness that supplies synthetic authentication in memory to verify access control. Keep credentials in the harness and out of copied requests, terminal commands and notes.

- Authenticate as B. Send `GET /api/me/invoices/<id>` and `GET /api/me/invoices/<id>/pdf` for A’s invoice ID. Expect `404` from both.
- Authenticate as A. Send `GET /api/staff/sales-analytics?from=YYYY-MM-DD&to=YYYY-MM-DD`, using the same report dates. Expect `403`.

If a manual API harness is unavailable, the SCRUM-138 PostgreSQL integration test covers all three access checks.
