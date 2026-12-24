import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type CustomerEmailData, customerEmail } from './customer-emails.js';
import { renderEmailHtml, renderEmailText } from './email-layout.js';
import { MAIL_TRANSPORT, type MailTransport } from './mail.transport.js';

/**
 * One email about a customer's order: a cancel, a refund approval or a rejected return. It holds
 * plain data only; subject, text and HTML are built from `content` after the commit.
 */
export interface CustomerNoticeEmail {
  to: string;
  /** The customer's full name, shown next to the address. */
  name: string;
  content: CustomerEmailData;
  /** The notification saved with the change. Its emailedAt is set once the mail server accepts. */
  notificationId: bigint;
  /** For a refund approval: the refund whose notifiedAt is set at the same moment. */
  refundId?: bigint;
}

/**
 * SCRUM-44 and SCRUM-46. Emails the customer after the change has been committed (the same pattern
 * as the wishlist discount emails):
 * - the caller enqueues the email only after its transaction returned, so a rolled back change is
 *   never emailed;
 * - the email (subject, text and HTML) is built here, after the commit. If building fails, it is
 *   logged and nothing is sent; the cancel or refund stays done;
 * - the sent time is written only when the mail server accepted the message, and only if no sent
 *   time is set yet, so it is never recorded twice;
 * - a failed email is logged and changes nothing else: the cancel or refund stays done. It is not
 *   retried; the customer still sees the new status on the Orders page.
 */
@Injectable()
export class CustomerNoticeMailer {
  private readonly logger = new Logger(CustomerNoticeMailer.name);
  // One email at a time, in the order the changes were committed.
  private pending = Promise.resolve();

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  enqueue(email: CustomerNoticeEmail): void {
    this.pending = this.pending.then(() => this.sendOne(email));
  }

  /** Resolves when every email enqueued so far has been handled (for tests). */
  idle(): Promise<void> {
    return this.pending;
  }

  private async sendOne(email: CustomerNoticeEmail): Promise<void> {
    let message: { subject: string; text: string; html: string };
    try {
      const parts = customerEmail(email.content);
      const appUrl = this.config.get('APP_URL', { infer: true });
      message = {
        subject: parts.subject,
        text: renderEmailText(parts, appUrl),
        html: renderEmailHtml(parts, appUrl),
      };
    } catch {
      // Never log the data: it holds the customer's name and order.
      this.logger.warn('Could not build an order email.');
      return;
    }

    try {
      const result: { accepted?: unknown } | undefined =
        await this.transport.sendMail({
          from: this.config.get('MAIL_FROM', { infer: true }),
          to: { name: email.name, address: email.to },
          subject: message.subject,
          text: message.text,
          html: message.html,
        });
      if (!Array.isArray(result?.accepted) || result.accepted.length !== 1) {
        this.logger.warn('The mail server did not accept an order email.');
        return;
      }
    } catch {
      // Never log the address or the message: they are the customer's personal data.
      this.logger.warn('Could not send an order email.');
      return;
    }

    const sentAt = new Date();
    try {
      await this.prisma.notification.updateMany({
        where: { id: email.notificationId, emailedAt: null },
        data: { emailedAt: sentAt },
      });
      if (email.refundId !== undefined) {
        await this.prisma.refund.updateMany({
          where: { id: email.refundId, notifiedAt: null },
          data: { notifiedAt: sentAt },
        });
      }
    } catch {
      this.logger.warn('Could not record that an order email was sent.');
    }
  }
}
