import type { AgentConversation, CustomerDetails } from "../../services/supportApi";
import { money } from "../../utils/format";
import { cartCount, deliveryLabel, orderContents, shortDate } from "../../utils/supportCustomer";
import { useCustomerDetails } from "./useCustomerDetails";

function Cart({ cart }: { cart: CustomerDetails["cart"] }) {
  return (
    <section aria-label="Cart">
      <h4>
        Cart <span>{cartCount(cart.items)}</span>
      </h4>
      {cart.items.length === 0 ? (
        <p className="desk-none">The cart is empty.</p>
      ) : (
        <>
          <ul>
            {cart.items.map((item) => (
              <li key={item.productId}>
                <span>
                  {item.quantity} × {item.name}
                </span>
                <b>{money(item.lineTotal)}</b>
              </li>
            ))}
          </ul>
          <p className="desk-total">
            <span>Total</span>
            <b>{money(cart.total)}</b>
          </p>
        </>
      )}
    </section>
  );
}

function Orders({ orders }: { orders: CustomerDetails["orders"] }) {
  return (
    <section aria-label="Latest orders">
      <h4>Latest orders</h4>
      {orders.length === 0 ? (
        <p className="desk-none">No orders yet.</p>
      ) : (
        <ul>
          {orders.map((order) => (
            <li className="desk-order" key={String(order.id)}>
              <span>
                <b>{order.orderNumber}</b>
                <em className={`desk-delivery is-${order.status}`}>
                  {deliveryLabel(order.status)}
                </em>
              </span>
              <small>
                {shortDate(order.placedAt)} · {money(order.total)}
              </small>
              <small>{orderContents(order.items)}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Wishlist({ wishlist }: { wishlist: CustomerDetails["wishlist"] }) {
  return (
    <section aria-label="Wishlist">
      <h4>Wishlist</h4>
      {wishlist.length === 0 ? (
        <p className="desk-none">No saved products on the account.</p>
      ) : (
        <ul>
          {wishlist.map((item) => (
            <li key={String(item.productId)}>
              <span>
                {item.name}
                {!item.inStock && <small>Out of stock</small>}
              </span>
              <b>{money(item.price)}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * SCRUM-49 and SCRUM-50. Who the open request is from. For a signed-in customer also their cart,
 * latest orders and wishlist; for a guest only the name and email they gave.
 */
export function CustomerPanel({ request }: { request: AgentConversation | null }) {
  const registered = request?.customer.type === "customer";
  const account = useCustomerDetails(
    request && registered ? String(request.conversation.id) : null,
  );
  if (!request) {
    return (
      <aside className="desk-customer" aria-label="Customer">
        <p className="desk-empty">No request selected.</p>
      </aside>
    );
  }
  const { customer } = request;
  const { details, error, loading, reload } = account;
  return (
    <aside className="desk-customer" aria-label="Customer">
      <span className="avatar" aria-hidden="true">
        {registered ? customer.name.charAt(0).toUpperCase() : "G"}
      </span>
      <span className="desk-customer-kind">{registered ? "Customer" : "Guest"}</span>
      <h3>{customer.name}</h3>
      {customer.email ? <p>{customer.email}</p> : <p>No email given</p>}
      {registered && (
        <div className="desk-account">
          {details && <p>Member since {shortDate(details.memberSince)}</p>}
          {error && (
            <p className="support-error" role="alert">
              {error}
            </p>
          )}
          {!details && loading && (
            <p className="desk-none" role="status">
              Loading the account…
            </p>
          )}
          {details && (
            <>
              <Cart cart={details.cart} />
              <Orders orders={details.orders} />
              <Wishlist wishlist={details.wishlist} />
            </>
          )}
          <button type="button" className="desk-clear" disabled={loading} onClick={reload}>
            {loading ? "Refreshing…" : error && !details ? "Try again" : "Refresh"}
          </button>
        </div>
      )}
    </aside>
  );
}
