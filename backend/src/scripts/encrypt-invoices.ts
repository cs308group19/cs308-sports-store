import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import { encryptOldInvoices } from '../invoices/encrypt-old-invoices.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parseEncryptInvoicesArgs, UsageError } from './cli.js';

/**
 * Encrypts the name and address on the invoices saved before new ones were encrypted. Back up the
 * database first. The first command only counts, the second one changes the rows:
 *
 *   npm run invoices:encrypt
 *   npm run invoices:encrypt -- --apply
 */
async function main() {
  const { apply } = parseEncryptInvoicesArgs(process.argv.slice(2));

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const { readable, encrypted } = await encryptOldInvoices(
      app.get(PrismaService),
      app.get(FieldEncryptionService),
      apply,
    );
    console.log(`invoices with a readable name or address: ${readable}`);
    console.log(
      apply
        ? `encrypted now: ${encrypted}`
        : 'nothing was changed. Add -- --apply to encrypt them.',
    );
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
