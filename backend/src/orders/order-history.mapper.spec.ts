import {
  type OrderHistoryRecord,
  toOrderHistoryItem,
} from './order-history.mapper.js';

/** SCRUM-27. What the order history page shows for one saved order. */
describe('toOrderHistoryItem', () => {
  const record = (
    overrides: Partial<OrderHistoryRecord> = {},
  ): OrderHistoryRecord => ({
    id: 12n,
    orderNumber: 'ORD-2026-000012',
    status: 'in_transit',
    totalAmount: '291.50',
    createdAt: new Date('2026-11-20T09:30:00.000Z'),
    invoice: null,
    deliveries: [{ status: 'in_transit' }],
    items: [
      {
        id: 21n,
        productId: 3n,
        productName: 'Court Vision Elite',
        productModel: 'CV-ELT-25',
        productImageUrl: null,
        quantity: 2,
        unitListPrice: '145.75',
        discountRate: '0.00',
        unitPricePaid: '145.75',
        lineTotal: '291.50',
        product: { reviews: [] },
        deliveries: [],
      },
    ],
    ...overrides,
  });

  it('sends the order with its number, date, status and total', () => {
    expect(toOrderHistoryItem(record())).toEqual({
      id: 12,
      orderNumber: 'ORD-2026-000012',
      placedAt: '2026-11-20T09:30:00.000Z',
      status: 'in_transit',
      total: 291.5,
      cancellable: false,
      // Bought on 20 November in Istanbul: returns close at 00:00 Istanbul on 21 December.
      returnDeadline: '2026-12-20T21:00:00.000Z',
      invoiceId: null,
      items: [
        {
          id: 21,
          productId: 3,
          name: 'Court Vision Elite',
          model: 'CV-ELT-25',
          imageUrl: null,
          quantity: 2,
          unitListPrice: 145.75,
          discountRate: 0,
          unitPricePaid: 145.75,
          lineTotal: 291.5,
          delivered: false,
          returnableQuantity: 0,
          returns: [],
          review: null,
        },
      ],
    });
  });

  it.each(['processing', 'in_transit', 'delivered', 'cancelled'])(
    'keeps the %s status',
    (status) => {
      expect(toOrderHistoryItem(record({ status })).status).toBe(status);
    },
  );

  it('can be cancelled only while the order and every delivery are processing', () => {
    const cancellable = (
      status: string,
      deliveries: OrderHistoryRecord['deliveries'],
    ) => toOrderHistoryItem(record({ status, deliveries })).cancellable;

    expect(
      cancellable('processing', [
        { status: 'processing' },
        { status: 'processing' },
      ]),
    ).toBe(true);
    expect(
      cancellable('processing', [
        { status: 'processing' },
        { status: 'in_transit' },
      ]),
    ).toBe(false);
    expect(cancellable('cancelled', [{ status: 'cancelled' }])).toBe(false);
  });

  describe('returns (SCRUM-45)', () => {
    // Bought on 20 November in Istanbul: day 30 is 20 December, returns close at 21:00 UTC.
    const day30 = new Date('2026-12-20T20:59:00.000Z');
    const day31 = new Date('2026-12-20T21:00:00.000Z');
    const returned = (
      returnNumber: string,
      status: string,
      quantity: number,
      refundedAt: Date | null = null,
    ) => ({
      quantity,
      unitPricePaid: '145.75',
      refundAmount: '157.41',
      returnRequest: {
        id: BigInt(returnNumber.slice(4)),
        returnNumber,
        status,
        refund: refundedAt ? { refundedAt } : null,
      },
    });
    const line = (overrides: Partial<OrderHistoryRecord['items'][number]> = {}) => ({
      ...record().items[0],
      deliveries: [{ id: 5n }],
      ...overrides,
    });
    const returnable = (
      overrides: Partial<OrderHistoryRecord> = {},
      now = day30,
    ) =>
      toOrderHistoryItem(record({ status: 'delivered', items: [line()], ...overrides }), now)
        .items[0].returnableQuantity;

    it('lets every unit of a delivered line be returned on day 30, and none on day 31', () => {
      expect(returnable({}, day30)).toBe(2);
      expect(returnable({}, day31)).toBe(0);
    });

    it('offers nothing before the line is delivered', () => {
      expect(returnable({ items: [line({ deliveries: [] })] })).toBe(0);
    });

    it('offers nothing on a cancelled order', () => {
      expect(returnable({ status: 'cancelled' })).toBe(0);
    });

    it('counts units in requests that were not rejected, and frees rejected ones', () => {
      expect(
        returnable({ items: [line({ returnItems: [returned('RET-1', 'requested', 1)] })] }),
      ).toBe(1);
      expect(
        returnable({ items: [line({ returnItems: [returned('RET-1', 'rejected', 2)] })] }),
      ).toBe(2);
    });

    it('lists each request with its refund date or its rejection reason', () => {
      const refundedAt = new Date('2026-12-05T10:00:00.000Z');
      const item = toOrderHistoryItem(
        record({
          status: 'delivered',
          notifications: [
            { title: 'Return RET-2 rejected', body: 'The box was opened.' },
            { title: 'Refund approved for RET-1', body: 'Refunded $157.41' },
          ],
          items: [
            line({
              returnItems: [
                returned('RET-1', 'refunded', 1, refundedAt),
                returned('RET-2', 'rejected', 1),
              ],
            }),
          ],
        }),
        day30,
      );
      expect(item.items[0].returns).toEqual([
        {
          id: '1',
          returnNumber: 'RET-1',
          status: 'refunded',
          quantity: 1,
          priceTotal: 145.75,
          taxShare: 11.66,
          refundAmount: 157.41,
          refundedAt: '2026-12-05T10:00:00.000Z',
          rejectionReason: null,
        },
        {
          id: '2',
          returnNumber: 'RET-2',
          status: 'rejected',
          quantity: 1,
          priceTotal: 145.75,
          taxShare: 11.66,
          refundAmount: 157.41,
          refundedAt: null,
          rejectionReason: 'The box was opened.',
        },
      ]);
      expect(item.items[0].returnableQuantity).toBe(1);
    });
  });

  it('uses the name stored on the order, not the current product name', () => {
    const item = toOrderHistoryItem(
      record({
        items: [
          {
            id: 22n,
            productId: 3n,
            productName: 'Old name',
            productModel: null,
            quantity: 1,
            unitListPrice: '10',
            discountRate: '0',
            unitPricePaid: '10',
            lineTotal: '10',
            productImageUrl: '/photo.webp',
            product: { reviews: [] },
            deliveries: [],
          },
        ],
      }),
    );
    expect(item.items[0]).toMatchObject({
      name: 'Old name',
      model: null,
      imageUrl: '/photo.webp',
    });
  });

  it('prefers the order-item photo snapshot over a later product image change', () => {
    const line = record().items[0];
    const product = { imageUrl: '/newer.webp', reviews: [] };
    const item = toOrderHistoryItem(
      record({
        items: [
          { ...line, productImageUrl: '/snapshot.webp', product },
          { ...line, productImageUrl: null, product },
        ],
      }),
    );
    expect(item.items.map((row) => row.imageUrl)).toEqual(['/snapshot.webp', null]);
  });

  it('gives each line its own id, so the same product twice keeps both lines apart', () => {
    const line = record().items[0];
    const item = toOrderHistoryItem(
      record({
        items: [line, { ...line, id: 23n, quantity: 1, lineTotal: '145.75' }],
      }),
    );
    expect(item.items.map((l) => [l.id, l.productId])).toEqual([
      [21, 3],
      [23, 3],
    ]);
  });

  it('keeps the invoice id so the customer can open that invoice again', () => {
    expect(toOrderHistoryItem(record({ invoice: { id: 44n } })).invoiceId).toBe(
      44,
    );
  });

  it('shows a rating without publishing an inapplicable comment status', () => {
    const line = record().items[0];
    const item = toOrderHistoryItem(
      record({
        items: [
          {
            ...line,
            product: {
              reviews: [
                {
                  rating: 4,
                  comment: 'Legacy text',
                  commentStatus: 'not_applicable',
                },
              ],
            },
          },
        ],
      }),
    );
    expect(item.items[0].review).toEqual({
      rating: 4,
      hasComment: true,
      commentStatus: null,
    });
  });

  it('attaches the customer review to every line for that product', () => {
    const line = record().items[0];
    const ratedProduct = {
      imageUrl: null,
      reviews: [
        {
          rating: 5,
          comment: null,
          commentStatus: 'not_applicable' as const,
        },
      ],
    };
    const item = toOrderHistoryItem(
      record({
        items: [
          { ...line, id: 21n, deliveries: [{ id: 1n }], product: ratedProduct },
          { ...line, id: 23n, deliveries: [{ id: 2n }], product: ratedProduct },
        ],
      }),
    );
    expect(item.items.map((l) => l.review)).toEqual([
      { rating: 5, hasComment: false, commentStatus: null },
      { rating: 5, hasComment: false, commentStatus: null },
    ]);
  });

  it('sends large BIGINT ids as strings so no digits are lost', () => {
    const id = 9007199254740993n;
    expect(toOrderHistoryItem(record({ id })).id).toBe('9007199254740993');
  });

  it('rejects a status the order history does not know', () => {
    expect(() => toOrderHistoryItem(record({ status: 'lost' }))).toThrow(
      'Unknown order status: lost',
    );
  });
});
