import type { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export interface EncryptOldInvoicesResult {
  /** Invoices whose name or address is still readable in the database. */
  readable: number;
  /** How many of them were encrypted now. 0 without `apply`. */
  encrypted: number;
}

/**
 * Encrypts the name and address of the invoices saved before new ones were encrypted. Without
 * `apply` it only counts them. Running it again does nothing.
 *
 * It refuses to start when the key cannot open every value that is already encrypted: with a
 * wrong key the names would be saved in a way that nobody else on the team can read.
 */
export async function encryptOldInvoices(
  prisma: Pick<PrismaService, 'invoice' | 'profile'>,
  encryption: FieldEncryptionService,
  apply: boolean,
): Promise<EncryptOldInvoicesResult> {
  const [invoices, profiles] = await Promise.all([
    prisma.invoice.findMany({
      select: { id: true, billedToName: true, billedToAddress: true },
      orderBy: { id: 'asc' },
    }),
    prisma.profile.findMany({
      where: { taxIdEncrypted: { not: null } },
      select: { taxIdEncrypted: true },
    }),
  ]);

  const saved = [
    ...profiles.map(({ taxIdEncrypted }) => taxIdEncrypted!),
    ...invoices.flatMap((row) => [row.billedToName, row.billedToAddress]),
  ].filter((value) => encryption.isEncrypted(value));
  if (saved.length === 0 && apply) {
    throw new Error(
      'Nothing in this database is encrypted yet, so the key cannot be checked. Nothing was changed.',
    );
  }
  for (const value of saved) {
    try {
      encryption.decrypt(value);
    } catch {
      throw new Error(
        'FIELD_ENCRYPTION_KEY does not open the data that is already in this database. Use the key of the team. Nothing was changed.',
      );
    }
  }

  const readable = invoices.filter(
    (row) =>
      !encryption.isEncrypted(row.billedToName) ||
      !encryption.isEncrypted(row.billedToAddress),
  );
  const result = { readable: readable.length, encrypted: 0 };
  if (!apply) return result;

  const lock = (value: string) =>
    encryption.isEncrypted(value) ? value : encryption.encrypt(value);
  for (const { id, billedToName, billedToAddress } of readable) {
    // The old values are part of the condition, so a second run at the same time changes nothing.
    const { count } = await prisma.invoice.updateMany({
      where: { id, billedToName, billedToAddress },
      data: {
        billedToName: lock(billedToName),
        billedToAddress: lock(billedToAddress),
      },
    });
    result.encrypted += count;
  }
  return result;
}
