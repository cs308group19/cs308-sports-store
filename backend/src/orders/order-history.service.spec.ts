import { OrderHistoryService } from './order-history.service.js';

/** SCRUM-27. A customer sees only their own orders, newest first. */
describe('OrderHistoryService', () => {
  const setup = (rows: unknown[] = []) => {
    const prisma = {
      order: { findMany: vi.fn().mockResolvedValue(rows) },
    };
    const service = new OrderHistoryService(prisma as never);
    return { service, prisma };
  };

  it('asks only for the orders of the signed-in customer, newest first', async () => {
    const { service, prisma } = setup();
    await service.listForUser('user-1');

    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('selects only what the page shows, including each line id and model', async () => {
    const { service, prisma } = setup();
    await service.listForUser('user-1');

    const query = prisma.order.findMany.mock.calls[0][0];
    expect(query).not.toHaveProperty('include');
    expect(Object.keys(query.select).sort()).toEqual(
      [
        'createdAt',
        'deliveries',
        'id',
        'invoice',
        'items',
        'notifications',
        'orderNumber',
        'status',
        'totalAmount',
      ].sort(),
    );
    expect(query.select.invoice).toEqual({ select: { id: true } });
    // Every delivery of the order, whatever its status, decides whether it can be cancelled.
    expect(query.select.deliveries).toEqual({ select: { status: true } });
    expect(query.select.notifications).toEqual({
      where: { type: 'refund' },
      select: { title: true, body: true },
    });
    expect(query.select.items.select.returnItems).toMatchObject({
      orderBy: { id: 'asc' },
      select: { quantity: true, refundAmount: true },
    });
    expect(query.select.items.select).toMatchObject({
      id: true,
      productModel: true,
      productImageUrl: true,
      unitListPrice: true,
      discountRate: true,
      unitPricePaid: true,
      product: {
        select: {
          reviews: {
            where: { userId: 'user-1' },
            select: { rating: true, comment: true, commentStatus: true },
            take: 1,
          },
        },
      },
      deliveries: {
        where: { status: 'delivered' },
        select: { id: true },
        take: 1,
      },
    });
    expect(query.select.items.select).not.toHaveProperty('review');
    expect(query.select.items.select.product.select).not.toHaveProperty(
      'price',
    );
    expect(query.select.items.select.product.select).not.toHaveProperty(
      'discountRate',
    );
  });

  it('returns an empty list when the customer has no orders', async () => {
    const { service } = setup([]);
    await expect(service.listForUser('user-1')).resolves.toEqual([]);
  });

  it('maps each saved order into the history entry', async () => {
    const { service } = setup([
      {
        id: 2n,
        orderNumber: 'ORD-2',
        status: 'delivered',
        totalAmount: '50.00',
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        invoice: { id: 9n },
        deliveries: [],
        items: [
          {
            id: 40n,
            productId: 7n,
            productName: 'Socks',
            productModel: 'SK-01',
            quantity: 1,
            unitListPrice: '50.00',
            discountRate: '0.00',
            unitPricePaid: '50.00',
            lineTotal: '50.00',
            productImageUrl: null,
            product: { reviews: [] },
            deliveries: [],
          },
        ],
      },
    ]);

    await expect(service.listForUser('user-1')).resolves.toEqual([
      expect.objectContaining({
        id: 2,
        status: 'delivered',
        total: 50,
        invoiceId: 9,
        items: [expect.objectContaining({ id: 40, model: 'SK-01' })],
      }),
    ]);
  });
});
