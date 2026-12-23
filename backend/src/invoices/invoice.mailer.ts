import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { formatAmount } from './invoice.format.js';
import { invoicePdfFilename } from './invoice.pdf.js';
import { MAIL_TRANSPORT, type MailTransport } from '../mail/mail.transport.js';
import type { InvoiceResponse } from './invoice.types.js';

/** SCRUM-26. Writes the invoice email and hands it to the mail server. Throws when sending fails. */
@Injectable()
export class InvoiceMailer {
  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  async send(invoice: InvoiceResponse, pdf: Buffer): Promise<void> {
    const cancelled = invoice.status === 'cancelled';
    const subject = `Your RALLY invoice ${invoice.invoiceNumber}`;
    const attachmentNote = `Your invoice ${invoice.invoiceNumber} is attached as a PDF.`;
    const orderThanks = `Thank you for your order ${invoice.orderNumber}.`;
    let orderDetails: string[];
    if (cancelled) {
      orderDetails = [
        `Order ${invoice.orderNumber} was cancelled.`,
        attachmentNote,
      ];
    } else if (invoice.paid) {
      orderDetails = [
        `${orderThanks} We received your payment of ${formatAmount(invoice.total, invoice.currency)}.`,
        attachmentNote,
        '',
        'Returns are accepted within 30 days of purchase.',
      ];
    } else {
      orderDetails = [orderThanks, attachmentNote];
    }
    await this.transport.sendMail({
      from: this.config.get('MAIL_FROM', { infer: true }),
      to: invoice.billedTo.email,
      subject: cancelled ? `${subject} (order cancelled)` : subject,
      text: [
        `Hi ${invoice.billedTo.name},`,
        '',
        ...orderDetails,
        '',
        invoice.seller.name,
      ].join('\n'),
      attachments: [
        {
          filename: invoicePdfFilename(invoice.invoiceNumber),
          content: pdf,
          contentType: 'application/pdf',
        },
      ],
    });
  }
}
