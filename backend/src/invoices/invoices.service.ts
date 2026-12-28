import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import { type DecimalLike, toNumber } from '../common/money.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { invoiceDateRange } from './invoice-date-range.js';
import { INVOICE_TIME_ZONE } from './invoice.format.js';
import { type InvoiceRecord, toInvoiceResponse } from './invoice.mapper.js';
import { InvoiceMailer } from './invoice.mailer.js';
import { buildInvoicePdf, invoicePdfFilename } from './invoice.pdf.js';
import type { InvoiceResponse, StaffInvoiceSummary } from './invoice.types.js';

const NOT_FOUND = 'Invoice not found.';
const NOT_READABLE = 'This invoice cannot be opened right now.';
/** Shown in the managers' list for an invoice that this server's key cannot open. */
const NAME_NOT_READABLE = 'Name not available';
const MAX_EMAIL_ERROR_LENGTH = 500;
const EMAIL_STATUS_WRITE_DELAYS_MS = [0, 100, 300];
const STALE_PENDING_MIN_AGE_MS = 2 * 60 * 1000;
const STALE_PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type InvoiceEmailResult =
  | { emailStatus: 'sent'; emailedAt: Date; emailError: null }
  | { emailStatus: 'failed'; emailError: string };

interface StaffInvoiceRow extends Omit<
  StaffInvoiceSummary,
  'issuedAt' | 'total'
> {
  issuedAt: Date;
  total: DecimalLike;
}

/** Injection token: the pauses before each attempt to send an invoice email. */
export const INVOICE_RETRY_DELAYS = Symbol('INVOICE_RETRY_DELAYS');
export const DEFAULT_INVOICE_RETRY_DELAYS: readonly number[] = [
  0, 2_000, 10_000,
];
/** Mail server codes worth trying again: the server was down or slow, not the address wrong. */
const RETRYABLE_EMAIL_CODES = new Set([
  'ECONNREFUSED',
  'ECONNECTION',
  'ESOCKET',
  'ETIMEDOUT',
  'ECONNECTIONTIMEOUT',
  'ESOCKETTIMEDOUT',
]);

/** What went wrong with an email, in words that are safe to store: no host, port or login. */
export function describeEmailError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : undefined;
  let message: string;
  switch (code) {
    case 'ECONNREFUSED':
    case 'ECONNECTION':
    case 'ESOCKET':
    case 'ENOTFOUND':
    case 'EDNS':
      message = 'Could not connect to the mail server.';
      break;
    case 'ETIMEDOUT':
    case 'ECONNECTIONTIMEOUT':
    case 'ESOCKETTIMEDOUT':
      message = 'The mail server did not answer in time.';
      break;
    case 'EAUTH':
      message = 'The mail server rejected the login.';
      break;
    case 'EENVELOPE':
      message = 'The mail server refused the recipient address.';
      break;
    default: {
      const detail =
        error instanceof Error ? (error.message.split('\n')[0] ?? '') : '';
      message = detail
        ? `Email could not be sent: ${detail}`
        : 'Email could not be sent.';
    }
  }
  return (code ? `${message} (${code})` : message).slice(
    0,
    MAX_EMAIL_ERROR_LENGTH,
  );
}

/** Everything an invoice is built from: the invoice, its order, the order lines and the payments. */
const invoiceInclude = {
  user: { select: { email: true } },
  order: {
    include: {
      items: { orderBy: { id: 'asc' as const } },
      payments: { orderBy: { id: 'asc' as const } },
    },
  },
};

/** Reads invoices from the records saved at order time and generates their PDFs. */
@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(InvoiceMailer) private readonly mailer: InvoiceMailer,
    @Inject(FieldEncryptionService)
    private readonly encryption: FieldEncryptionService,
    @Optional()
    @Inject(INVOICE_RETRY_DELAYS)
    private readonly retryDelays: readonly number[] = DEFAULT_INVOICE_RETRY_DELAYS,
  ) {}

  /**
   * The invoice of one customer. The owner is part of the query itself, so an invoice that belongs
   * to someone else is indistinguishable from one that does not exist: both are 404, never 403.
   */
  async getForUser(
    userId: string,
    invoiceId: bigint,
  ): Promise<InvoiceResponse> {
    const record = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, userId },
      include: invoiceInclude,
    });
    if (!record) throw new NotFoundException(NOT_FOUND);
    return this.open(record as InvoiceRecord);
  }

  /**
   * The saved rows as the invoice the page, the PDF and the email use. The name and the address
   * it is billed to are encrypted in the database.
   */
  private open(record: InvoiceRecord): InvoiceResponse {
    let billedToName: string;
    let billedToAddress: string;
    try {
      billedToName = this.encryption.decryptIfEncrypted(record.billedToName);
      billedToAddress = this.encryption.decryptIfEncrypted(
        record.billedToAddress,
      );
    } catch {
      this.logUnreadable(record.id);
      throw new InternalServerErrorException(NOT_READABLE);
    }
    return toInvoiceResponse({ ...record, billedToName, billedToAddress });
  }

  private logUnreadable(id: bigint | string) {
    this.logger.error(
      `Could not decrypt invoice ${id}. Is FIELD_ENCRYPTION_KEY correct?`,
    );
  }

  /** One invoice that cannot be opened must not hide all the others from the managers. */
  private listName(id: string, saved: string): string {
    try {
      return this.encryption.decryptIfEncrypted(saved);
    } catch {
      this.logUnreadable(id);
      return NAME_NOT_READABLE;
    }
  }

  /**
   * SCRUM-26. The same invoice as a PDF. It goes through getForUser, so the ownership rule is the
   * same: someone else's invoice is a 404.
   */
  async getPdfForUser(
    userId: string,
    invoiceId: bigint,
  ): Promise<{ filename: string; content: Buffer }> {
    return this.makePdf(await this.getForUser(userId, invoiceId));
  }

  /** SCRUM-41. All invoices issued in the requested store dates, newest first. */
  async listForManagers(
    startDate: unknown,
    endDate: unknown,
  ): Promise<StaffInvoiceSummary[]> {
    const { start, end } = invoiceDateRange(startDate, endDate);
    // Compute each local midnight explicitly in PostgreSQL so the bounds do not
    // depend on the connection's time zone or the driver's Date serialization.
    const invoices = await this.prisma.$queryRaw<StaffInvoiceRow[]>`
      SELECT invoice.id::text AS id,
             invoice.invoice_number AS "invoiceNumber",
             invoice.issued_at AT TIME ZONE 'UTC' AS "issuedAt",
             orders.order_number AS "orderNumber",
             invoice.billed_to_name AS "customerName",
             invoice.total_amount AS total,
             COALESCE((
               SELECT payment.currency
               FROM payments AS payment
               WHERE payment.order_id = invoice.order_id
                 AND payment.status IN ('succeeded', 'refunded')
               ORDER BY payment.id
               LIMIT 1
             ), 'USD') AS currency
      FROM invoices AS invoice
      JOIN orders ON orders.id = invoice.order_id
      WHERE invoice.issued_at >= (${start}::date::timestamp AT TIME ZONE ${INVOICE_TIME_ZONE}::text)
        AND invoice.issued_at < ((${end}::date + 1)::timestamp AT TIME ZONE ${INVOICE_TIME_ZONE}::text)
      ORDER BY invoice.issued_at DESC, invoice.id DESC
    `;
    return invoices.map(({ issuedAt, total, ...invoice }) => ({
      ...invoice,
      customerName: this.listName(invoice.id, invoice.customerName),
      issuedAt: issuedAt.toISOString(),
      total: toNumber(total),
    }));
  }

  /** Managers can view any issued invoice, through the role-guarded staff route. */
  async getPdfForManagers(invoiceId: bigint) {
    // The PostgreSQL adapter expects timestamp results in UTC. Keep the setting
    // local to this invoice read so it cannot affect other requests on the pool.
    const [, record] = await this.prisma.$transaction([
      this.prisma.$executeRaw`SET LOCAL TIME ZONE 'UTC'`,
      this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        include: invoiceInclude,
      }),
    ]);
    if (!record) throw new NotFoundException(NOT_FOUND);
    return this.makePdf(this.open(record as InvoiceRecord));
  }

  private async makePdf(invoice: InvoiceResponse) {
    return {
      filename: invoicePdfFilename(invoice.invoiceNumber),
      content: await buildInvoicePdf(invoice),
    };
  }

  /**
   * SCRUM-26. Emails the invoice, with its PDF attached, to the customer. Checkout calls this
   * after its transaction has committed. It never throws. A separate write records the email
   * outcome, with bounded retries if the database is temporarily unavailable.
   */
  async sendInvoiceEmail(invoiceId: bigint | number | string): Promise<void> {
    try {
      const id = BigInt(invoiceId);
      let result: InvoiceEmailResult;
      try {
        const record = await this.prisma.invoice.findUnique({
          where: { id },
          include: invoiceInclude,
        });
        if (!record) {
          this.logger.warn(`Invoice ${id} not found, no email sent.`);
          return;
        }
        const invoice = this.open(record as InvoiceRecord);
        if (!invoice.billedTo.email) {
          throw new Error('The customer has no email address.');
        }
        const pdf = await buildInvoicePdf(invoice);
        const delays = this.retryDelays.length > 0 ? this.retryDelays : [0];
        for (let attempt = 0; attempt < delays.length; attempt++) {
          const delay = delays[attempt] ?? 0;
          if (delay > 0) {
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
          try {
            await this.mailer.send(invoice, pdf);
            break;
          } catch (error) {
            const code = emailErrorCode(error);
            const again =
              code !== undefined &&
              RETRYABLE_EMAIL_CODES.has(code) &&
              attempt < delays.length - 1;
            if (again) continue;
            throw error;
          }
        }
        result = {
          emailStatus: 'sent',
          emailedAt: new Date(),
          emailError: null,
        };
      } catch (error) {
        const emailError = describeEmailError(error);
        this.logger.warn(`Invoice ${id} email failed: ${emailError}`);
        result = { emailStatus: 'failed', emailError };
      }
      await this.persistEmailResult(id, result);
    } catch {
      this.logger.error(
        `Could not process the email for invoice ${String(invoiceId)}.`,
      );
    }
  }

  private async persistEmailResult(
    id: bigint,
    result: InvoiceEmailResult,
  ): Promise<void> {
    for (const delay of EMAIL_STATUS_WRITE_DELAYS_MS) {
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      try {
        await this.prisma.invoice.update({ where: { id }, data: result });
        return;
      } catch {
        // An earlier write may have committed before its response was lost.
        // Retrying with the same outcome preserves the original timestamp.
      }
    }
    this.logger.error(
      `Could not record email status '${result.emailStatus}' for invoice ${id}.`,
    );
  }

  /**
   * Sends invoices still marked pending, issued between two minutes and a day ago.
   * After a restart, a pending invoice may have been accepted by SMTP before the
   * process could record it, so retrying it can send a duplicate.
   */
  async resendStalePending(now = new Date()): Promise<void> {
    try {
      const pending = await this.prisma.invoice.findMany({
        where: {
          emailStatus: 'pending',
          issuedAt: {
            gte: new Date(now.getTime() - STALE_PENDING_MAX_AGE_MS),
            lte: new Date(now.getTime() - STALE_PENDING_MIN_AGE_MS),
          },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 50,
      });
      for (const invoice of pending) {
        await this.sendInvoiceEmail(invoice.id);
      }
    } catch (error) {
      this.logger.error(
        `Could not resend pending invoice emails: ${describeEmailError(error)}`,
      );
    }
  }

  /** Sends one invoice email again. Someone else's invoice is a 404, as on the invoice page. */
  async resendForUser(
    userId: string,
    invoiceId: bigint,
  ): Promise<{ emailStatus: string }> {
    await this.getForUser(userId, invoiceId);
    await this.sendInvoiceEmail(invoiceId);
    const row = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { emailStatus: true },
    });
    return { emailStatus: row?.emailStatus ?? 'pending' };
  }
}

function emailErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = (error as { code: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}
