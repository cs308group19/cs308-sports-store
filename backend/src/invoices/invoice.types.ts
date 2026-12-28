/** Who sells. Printed on the invoice page and on the PDF, so both always show the same block. */
export interface InvoiceSeller {
  name: string;
  address: string;
  taxOffice: string;
  taxNumber: string;
}

export interface InvoiceLine {
  name: string;
  model: string | null;
  size?: string;
  quantity: number;
  /** Price per unit before the discount. */
  unitListPrice: number;
  /** Percent, 0–100. */
  discountRate: number;
  /** Price per unit the customer paid. */
  unitPricePaid: number;
  /** unitPricePaid × quantity, as saved at order time. */
  lineTotal: number;
}

export interface InvoicePayment {
  cardBrand: string | null;
  /** Last four digits only. The full number and the CVV are never stored. */
  cardLast4: string | null;
  transactionRef: string | null;
  processedAt: string | null;
}

/** Listed fields for an issued invoice. Its full contents are available as a PDF. */
export interface StaffInvoiceSummary {
  id: string;
  invoiceNumber: string;
  issuedAt: string;
  orderNumber: string;
  customerName: string;
  total: number;
  currency: string;
}

/**
 * SCRUM-25. GET /api/me/invoices/:id. Everything comes from the records saved at order time
 * (invoices, orders, order_items, payments), so a later price change never alters an old invoice.
 * Ids are strings because database ids are BIGINT.
 */
export interface InvoiceResponse {
  id: string;
  invoiceNumber: string;
  /** ISO 8601. */
  issuedAt: string;
  orderNumber: string;
  /** Order status: processing, in_transit, delivered or cancelled. */
  status: string;
  /**
   * True when the order was paid: its payment succeeded, or was refunded later after a cancel or
   * a full return (the invoice stays a record of the paid sale).
   */
  paid: boolean;
  seller: InvoiceSeller;
  billedTo: { name: string; email: string; address: string };
  deliverTo: {
    recipient: string;
    address: string;
    city: string | null;
    postalCode: string | null;
  };
  items: InvoiceLine[];
  /** Sum of the list prices, before discounts. */
  subtotal: number;
  /** What the discounts took off the list prices. */
  discountTotal: number;
  deliveryFee: number;
  tax: number;
  /** subtotal − discountTotal + deliveryFee + tax. */
  total: number;
  currency: string;
  payment: InvoicePayment | null;
  /** pending until the email leaves, then sent or failed. */
  emailStatus: 'pending' | 'sent' | 'failed';
}
