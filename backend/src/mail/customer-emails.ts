import { formatCents, toCents } from '../common/money.js';
import { productLabel } from '../common/product-label.js';
import { formatInvoiceDate } from '../invoices/invoice.format.js';
import type { EmailBlock, EmailLink, EmailParts } from './email-layout.js';

/**
 * SCRUM-44 and SCRUM-46. The cancel, refund and rejection emails. The services collect only plain
 * data inside their transaction (strings, amounts as the database's decimal text such as "59.40",
 * ISO dates); the mailer builds the email from it after the commit (`customerEmail`). Amounts are
 * turned into cents here, so a cancel or refund never depends on an email being built.
 *
 * These are the emails only. The in-app notifications keep their own texts (`cancelEmailText`,
 * `approvalText`, and the raw reason for a rejection), because the rejection reason is found again
 * by its notification title.
 */

/**
 * The card shown in a REFUND block: for a cancel, the card of the payment the cancel refunded; for a
 * return, the card of the order's successful payment the refund points to. Either part can be
 * missing.
 */
export interface EmailCard {
  brand: string | null | undefined;
  last4: string | null | undefined;
}

export interface CancelEmailData {
  kind: 'cancel';
  orderNumber: string;
  /** The customer's full name; the greeting uses its first word. */
  fullName: string;
  /**
   * True only when this cancel set a succeeded payment to refunded. False when no money was
   * taken (failed, pending or missing payment) or it was already refunded: no refund is promised.
   */
  refunded: boolean;
  /**
   * True when money was taken for this order at some point: this cancel refunded it, or it was
   * already refunded. False when no payment succeeded (failed, pending or missing): the email
   * then says no payment was taken.
   */
  paymentTaken: boolean;
  card: EmailCard;
  /** ISO time of the cancel, which is also when the simulated refund happened. */
  cancelledAt: string;
  /** `size` is the size bought, left out when the order line has none. */
  items: Array<{
    productName: string;
    size?: string;
    quantity: number;
    lineTotal: string;
  }>;
  /** Order.subtotal: the sum of the line totals, discounts included. */
  subtotal: string;
  /** Null for an order saved without a delivery fee: shown as $0.00. */
  deliveryFee: string | null;
  taxAmount: string;
  /** Order.totalAmount: what was paid and is refunded. */
  totalAmount: string;
}

export interface RefundEmailData {
  kind: 'refund';
  returnNumber: string;
  orderNumber: string;
  fullName: string;
  card: EmailCard;
  refundedAt: string;
  /** Each returned line: the unit price paid and its refund (price × quantity + tax share). */
  items: Array<{
    productName: string;
    size?: string;
    quantity: number;
    unitPricePaid: string;
    refundAmount: string;
  }>;
}

export interface RejectionEmailData {
  kind: 'rejection';
  returnNumber: string;
  orderNumber: string;
  fullName: string;
  /** The sales manager's reason, as typed. */
  reason: string;
}

export type CustomerEmailData =
  CancelEmailData | RefundEmailData | RejectionEmailData;

const MY_ORDERS: EmailLink = { label: 'My orders', path: '/orders' };
const MY_RETURNS: EmailLink = { label: 'My returns', path: '/returns' };
const HELP: EmailLink = { label: 'Help', path: '/support/requests' };

const REFUND_NOTE =
  'The amount goes back to the card you paid with. Banks can take up to 14 days to show it.';

/** "Hello Jamie," from the first word of the full name, or "Hello," without a name. */
export function greeting(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0];
  return first ? `Hello ${first},` : 'Hello,';
}

/** "Visa **** **** **** 4242", or "The card you paid with" when the brand or digits are missing. */
export function cardLine(card: EmailCard): string {
  return card.brand && card.last4
    ? `${card.brand} **** **** **** ${card.last4}`
    : 'The card you paid with';
}

function refundBlock(
  card: EmailCard,
  refundedAt: string,
  totalCents: number,
): EmailBlock {
  return {
    title: 'REFUND',
    rows: [
      { label: cardLine(card) },
      { label: `Refunded on ${formatInvoiceDate(refundedAt)}` },
    ],
    total: { label: 'Total', value: formatCents(totalCents) },
  };
}

/** "-$10.00" or "$10.00". */
function signedCents(cents: number): string {
  return cents < 0 ? `-${formatCents(-cents)}` : formatCents(cents);
}

/** SCRUM-44. The customer cancelled an order that was still processing. */
export function cancelEmail(data: CancelEmailData): EmailParts {
  const { refunded } = data;
  // Nothing was ever charged: the block is a summary of the order, not a bill.
  const nothingCharged = !refunded && !data.paymentTaken;
  const totalCents = toCents(data.totalAmount);
  const total = formatCents(totalCents);
  const productRows = data.items.map((item) => ({
    label: `${productLabel(item)} × ${item.quantity}`,
    value: formatCents(toCents(item.lineTotal)),
  }));
  // Checkout saves the subtotal as the sum of the line totals. If an older order was saved
  // otherwise, one row shows the difference, so the rows still add up to the total.
  const linesCents = data.items.reduce(
    (sum, item) => sum + toCents(item.lineTotal),
    0,
  );
  const subtotalCents = toCents(data.subtotal);
  const adjustment =
    linesCents === subtotalCents
      ? []
      : [
          {
            label: 'Order adjustment',
            value: signedCents(subtotalCents - linesCents),
          },
        ];
  const breakdown: EmailBlock = {
    title: nothingCharged ? 'ORDER SUMMARY' : 'BREAKDOWN',
    rows: [
      ...productRows,
      ...adjustment,
      {
        label: 'Delivery',
        value: formatCents(
          data.deliveryFee === null ? 0 : toCents(data.deliveryFee),
        ),
      },
      { label: 'Tax', value: formatCents(toCents(data.taxAmount)) },
    ],
    total: { label: 'Total', value: total },
    footnote: nothingCharged
      ? 'No payment was taken for this order. *Taxes included'
      : '*Taxes included',
  };
  return {
    subject: `Your RALLY order ${data.orderNumber} has been cancelled`,
    preheader: refunded
      ? `Order ${data.orderNumber} is cancelled and ${total} is refunded.`
      : `Order ${data.orderNumber} is cancelled.`,
    heading: 'ORDER CANCELLED',
    reference: `Order No. ${data.orderNumber}`,
    greeting: greeting(data.fullName),
    paragraphs: [
      refunded
        ? `We have cancelled your order ${data.orderNumber} as you asked. Nothing was shipped and the full amount has been refunded. You can see the details below.`
        : `We have cancelled your order ${data.orderNumber} as you asked. Nothing was shipped. You can see the details below.`,
    ],
    note: refunded ? REFUND_NOTE : undefined,
    blocks: refunded
      ? [refundBlock(data.card, data.cancelledAt, totalCents), breakdown]
      : [breakdown],
    links: [MY_ORDERS, HELP],
  };
}

/** SCRUM-46. The sales manager approved a return and the refund was made. */
export function refundEmail(data: RefundEmailData): EmailParts {
  // The same cents as the refund itself: price paid × quantity, plus the line's tax share.
  const lines = data.items.map((item) => ({
    label: `${productLabel(item)} × ${item.quantity}`,
    priceCents: toCents(item.unitPricePaid) * item.quantity,
    refundCents: toCents(item.refundAmount),
  }));
  const totalCents = lines.reduce((sum, line) => sum + line.refundCents, 0);
  const taxCents = lines.reduce(
    (sum, line) => sum + line.refundCents - line.priceCents,
    0,
  );
  const total = formatCents(totalCents);
  return {
    subject: `Your refund for return ${data.returnNumber} has been approved`,
    preheader: `${total} is refunded for return ${data.returnNumber}.`,
    heading: 'REFUND APPROVED',
    reference: `Return No. ${data.returnNumber} · Order No. ${data.orderNumber}`,
    greeting: greeting(data.fullName),
    paragraphs: [
      `Your refund has been approved. We have received the items you returned and refunded ${total} to the card you paid with for order ${data.orderNumber}.`,
    ],
    note: REFUND_NOTE,
    blocks: [
      refundBlock(data.card, data.refundedAt, totalCents),
      {
        title: 'BREAKDOWN',
        rows: [
          ...lines.map((line) => ({
            label: line.label,
            value: formatCents(line.priceCents),
          })),
          { label: 'Tax', value: formatCents(taxCents) },
        ],
        total: { label: 'Total', value: total },
        footnote:
          '*Taxes included. Refunds use the price you paid, discount included. Delivery is not refunded on returns.',
      },
    ],
    links: [MY_ORDERS, MY_RETURNS, HELP],
  };
}

/** SCRUM-46. The sales manager rejected a return; the reason is plain text. */
export function rejectionEmail(data: RejectionEmailData): EmailParts {
  return {
    subject: `Update on your return request ${data.returnNumber}`,
    preheader: `Your return ${data.returnNumber} was not accepted.`,
    heading: 'RETURN REJECTED',
    reference: `Return No. ${data.returnNumber} · Order No. ${data.orderNumber}`,
    greeting: greeting(data.fullName),
    paragraphs: [
      'We have reviewed your return request and could not accept it, so no refund was made.',
    ],
    note: 'If you have a question, open a support request from your account.',
    blocks: [{ title: 'REASON', rows: [{ label: data.reason }] }],
    links: [MY_ORDERS, MY_RETURNS, HELP],
  };
}

/** The email for any of the three, from the data the service queued. */
export function customerEmail(data: CustomerEmailData): EmailParts {
  switch (data.kind) {
    case 'cancel':
      return cancelEmail(data);
    case 'refund':
      return refundEmail(data);
    case 'rejection':
      return rejectionEmail(data);
  }
}
