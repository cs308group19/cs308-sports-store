import { randomBytes } from 'node:crypto';
import { fakeConfig } from '../../test/helpers/test-env.js';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import { encryptOldInvoices } from './encrypt-old-invoices.js';

type Row = { id: bigint; billedToName: string; billedToAddress: string };

describe('encryptOldInvoices', () => {
  const encryption = new FieldEncryptionService(fakeConfig());
  const otherKey = new FieldEncryptionService(
    fakeConfig({ FIELD_ENCRYPTION_KEY: randomBytes(32).toString('base64') }),
  );
  const setup = (
    rows: Row[],
    taxIds: string[] = [encryption.encrypt('1234567890')],
  ) => ({
    invoice: {
      findMany: vi.fn(async () => rows.map((row) => ({ ...row }))),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const row = rows.find(
          (one) =>
            one.id === where.id &&
            one.billedToName === where.billedToName &&
            one.billedToAddress === where.billedToAddress,
        );
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      }),
    },
    profile: {
      findMany: vi.fn(async () =>
        taxIds.map((taxIdEncrypted) => ({ taxIdEncrypted })),
      ),
    },
  });
  const oldRows = (): Row[] => [
    { id: 1n, billedToName: 'Jamie Taylor', billedToAddress: 'Harbour Road' },
    {
      id: 2n,
      billedToName: encryption.encrypt('Ayşe Yılmaz'),
      billedToAddress: encryption.encrypt('Moda Caddesi 12'),
    },
    { id: 3n, billedToName: 'Casey Morgan', billedToAddress: 'Main Street' },
  ];

  it('only counts without apply', async () => {
    const rows = oldRows();
    const prisma = setup(rows);

    expect(
      await encryptOldInvoices(prisma as never, encryption, false),
    ).toEqual({ readable: 2, encrypted: 0 });
    expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
    expect(rows[0].billedToName).toBe('Jamie Taylor');
  });

  it('encrypts the old invoices, leaves the others alone, and does nothing the second time', async () => {
    const rows = oldRows();
    const already = { ...rows[1] };
    const prisma = setup(rows);

    expect(await encryptOldInvoices(prisma as never, encryption, true)).toEqual(
      {
        readable: 2,
        encrypted: 2,
      },
    );
    expect(
      rows.map((row) => [
        encryption.decrypt(row.billedToName),
        encryption.decrypt(row.billedToAddress),
      ]),
    ).toEqual([
      ['Jamie Taylor', 'Harbour Road'],
      ['Ayşe Yılmaz', 'Moda Caddesi 12'],
      ['Casey Morgan', 'Main Street'],
    ]);
    expect(rows[1]).toEqual(already);
    expect(await encryptOldInvoices(prisma as never, encryption, true)).toEqual(
      {
        readable: 0,
        encrypted: 0,
      },
    );
  });

  it('finishes an invoice that is only half encrypted', async () => {
    const billedToName = encryption.encrypt('Jamie Taylor');
    const rows = [{ id: 1n, billedToName, billedToAddress: 'Harbour Road' }];

    await encryptOldInvoices(setup(rows) as never, encryption, true);

    expect(rows[0].billedToName).toBe(billedToName);
    expect(encryption.decrypt(rows[0].billedToAddress)).toBe('Harbour Road');
  });

  it.each([true, false])(
    'refuses a key that does not open the saved data (apply: %s)',
    async (apply) => {
      const prisma = setup(oldRows());

      await expect(
        encryptOldInvoices(prisma as never, otherKey, apply),
      ).rejects.toThrow(/does not open/);
      expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
    },
  );

  it('refuses to change anything when there is nothing to check the key with', async () => {
    const prisma = setup([oldRows()[0]], []);

    await expect(
      encryptOldInvoices(prisma as never, encryption, true),
    ).rejects.toThrow(/cannot be checked/);
    expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
  });
});
