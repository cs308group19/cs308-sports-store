import { mergeByProduct, StockService } from './stock.service.js';

interface SizeRow {
  id: bigint;
  productId: bigint;
  size: string;
  stockQuantity: number;
}

/** SCRUM-44 and SCRUM-46. Putting products back in stock inside the caller's transaction. */
describe('StockService', () => {
  /** A transaction client that records the locks, each UPDATE with its values and the sizes. */
  const setup = (sizes: SizeRow[] = []) => {
    const updates: Array<{ sql: string; values: unknown[] }> = [];
    /** What happened, in order: `lock 4`, `product 4`, `size 41`. */
    const steps: string[] = [];
    const tx = {
      $queryRaw: vi.fn((strings: TemplateStringsArray, id: bigint) => {
        expect(strings.join('?')).toContain('FOR NO KEY UPDATE');
        steps.push(`lock ${id}`);
        return Promise.resolve([{ id }]);
      }),
      productVariant: {
        findMany: vi.fn(({ where }: { where: { productId: bigint } }) =>
          Promise.resolve(
            sizes.filter(({ productId }) => productId === where.productId),
          ),
        ),
        update: vi.fn(
          ({
            where,
            data,
          }: {
            where: { id: bigint };
            data: { stockQuantity: { increment: number } };
          }) => {
            const row = sizes.find(({ id }) => id === where.id)!;
            row.stockQuantity += data.stockQuantity.increment;
            steps.push(`size ${row.size}`);
            return Promise.resolve({ id: row.id });
          },
        ),
      },
      $executeRaw: vi.fn(
        (strings: TemplateStringsArray, ...values: unknown[]) => {
          updates.push({ sql: strings.join('?'), values });
          steps.push(`product ${values[2] as bigint}`);
          return Promise.resolve(1);
        },
      ),
    };
    return { stock: new StockService(), tx, updates, steps };
  };

  it('adds each quantity back and lowers popularity on a cancel', async () => {
    const { stock, tx, updates } = setup();
    await stock.putBack(tx as never, [{ productId: 4n, quantity: 2 }], {
      lowerPopularity: true,
    });

    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toContain('stock_quantity = stock_quantity + ?');
    expect(updates[0].sql).toContain(
      'popularity = GREATEST(popularity - ?, 0)',
    );
    // quantity, popularity drop, product id
    expect(updates[0].values).toEqual([2, 2, 4n]);
  });

  it('leaves popularity alone for a return', async () => {
    const { stock, tx, updates } = setup();
    await stock.putBack(tx as never, [{ productId: 4n, quantity: 2 }], {
      lowerPopularity: false,
    });

    expect(updates[0].values).toEqual([2, 0, 4n]);
  });

  it('updates products in ascending id order, one update per product', async () => {
    const { stock, tx, updates } = setup();
    await stock.putBack(
      tx as never,
      [
        { productId: 12n, quantity: 1 },
        { productId: 3n, quantity: 2 },
        { productId: 12n, quantity: 4 },
      ],
      { lowerPopularity: false },
    );

    expect(updates.map(({ values }) => [values[2], values[0]])).toEqual([
      [3n, 2],
      [12n, 5],
    ]);
  });

  const shoeSizes = (): SizeRow[] => [
    { id: 70n, productId: 7n, size: '40', stockQuantity: 1 },
    { id: 71n, productId: 7n, size: '41', stockQuantity: 4 },
    { id: 72n, productId: 7n, size: '42', stockQuantity: 0 },
  ];

  it('puts units back in the size that was bought and leaves the total to the trigger', async () => {
    const sizes = shoeSizes();
    const { stock, tx, updates, steps } = setup(sizes);
    await stock.putBack(
      tx as never,
      [
        { productId: 7n, variantId: 72n, quantity: 1 },
        { productId: 4n, variantId: null, quantity: 3 },
        { productId: 7n, variantId: 70n, quantity: 2 },
      ],
      { lowerPopularity: true },
    );

    expect(sizes.map(({ stockQuantity }) => stockQuantity)).toEqual([3, 4, 1]);
    // quantity, popularity drop, product id: the sized product's own quantity is not changed.
    expect(updates.map(({ values }) => values)).toEqual([
      [3, 3, 4n],
      [0, 3, 7n],
    ]);
    // Every product is locked before anything of it changes.
    expect(steps).toEqual([
      'lock 4',
      'product 4',
      'lock 7',
      'product 7',
      'size 42',
      'size 40',
    ]);
  });

  it.each([
    ['no recorded size', null],
    ['a size the product does not have', 99n],
  ])(
    'puts units with %s in the middle size of a product with sizes',
    async (_case, variantId) => {
      const sizes = shoeSizes();
      const { stock, tx } = setup(sizes);
      await stock.putBack(
        tx as never,
        [{ productId: 7n, variantId, quantity: 2 }],
        { lowerPopularity: false },
      );

      expect(sizes.map(({ stockQuantity }) => stockQuantity)).toEqual([
        1, 6, 0,
      ]);
    },
  );

  it('does nothing when there is nothing to put back', async () => {
    const { stock, tx } = setup();
    await stock.putBack(tx as never, [], { lowerPopularity: true });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('sorts ids larger than a JavaScript number exactly', () => {
    expect(
      mergeByProduct([
        { productId: 9007199254740993n, quantity: 1 },
        { productId: 9007199254740992n, quantity: 1 },
      ]).map(({ productId }) => productId),
    ).toEqual([9007199254740992n, 9007199254740993n]);
  });
});
