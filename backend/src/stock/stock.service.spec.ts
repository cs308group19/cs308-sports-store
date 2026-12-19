import { mergeByProduct, StockService } from './stock.service.js';

/** SCRUM-44 and SCRUM-46. Putting products back in stock inside the caller's transaction. */
describe('StockService', () => {
  /** A transaction client that records each UPDATE with its values. */
  const setup = () => {
    const updates: Array<{ sql: string; values: unknown[] }> = [];
    const tx = {
      $executeRaw: vi.fn(
        (strings: TemplateStringsArray, ...values: unknown[]) => {
          updates.push({ sql: strings.join('?'), values });
          return Promise.resolve(1);
        },
      ),
    };
    return { stock: new StockService(), tx, updates };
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
