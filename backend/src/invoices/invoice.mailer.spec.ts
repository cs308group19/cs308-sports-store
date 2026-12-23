import { makeInvoiceRecord } from '../../test/helpers/invoice-fixture.js';
import { fakeConfig } from '../../test/helpers/test-env.js';
import { toInvoiceResponse } from './invoice.mapper.js';
import { InvoiceMailer } from './invoice.mailer.js';

/** SCRUM-26. The email that carries the invoice PDF. */
describe('InvoiceMailer', () => {
  const invoice = toInvoiceResponse(makeInvoiceRecord());
  const pdf = Buffer.from('%PDF-1.3 test');
  const config = fakeConfig({ MAIL_FROM: 'RALLY <no-reply@rally.store>' });

  it('sends the PDF to the customer from the configured sender', async () => {
    const transport = { sendMail: vi.fn().mockResolvedValue({}) };

    await new InvoiceMailer(transport as never, config).send(invoice, pdf);

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const message = transport.sendMail.mock.calls[0][0];
    expect(message.from).toBe('RALLY <no-reply@rally.store>');
    expect(message.to).toBe('jamie@rally.store');
    expect(message.subject).toBe('Your RALLY invoice INV-2026-000007');
    expect(message.text).toBe(
      [
        'Hi Jamie Taylor,',
        '',
        'Thank you for your order RLY-2026-000042. We received your payment of $236.52.',
        'Your invoice INV-2026-000007 is attached as a PDF.',
        '',
        'Returns are accepted within 30 days of purchase.',
        '',
        invoice.seller.name,
      ].join('\n'),
    );
    expect(message.attachments).toEqual([
      {
        filename: 'INV-2026-000007.pdf',
        content: pdf,
        contentType: 'application/pdf',
      },
    ]);
  });

  it.each(['missing', 'failed'])(
    'sends the invoice without confirming payment when the payment is %s',
    async (paymentState) => {
      const record = makeInvoiceRecord();
      const payments =
        paymentState === 'missing'
          ? []
          : record.order.payments.map((payment) => ({
              ...payment,
              status: 'failed',
            }));
      const unpaidInvoice = toInvoiceResponse(
        makeInvoiceRecord({}, { payments }),
      );
      expect(unpaidInvoice.paid).toBe(false);
      const transport = { sendMail: vi.fn().mockResolvedValue({}) };

      await new InvoiceMailer(transport as never, config).send(
        unpaidInvoice,
        pdf,
      );

      expect(transport.sendMail).toHaveBeenCalledExactlyOnceWith({
        from: 'RALLY <no-reply@rally.store>',
        to: 'jamie@rally.store',
        subject: 'Your RALLY invoice INV-2026-000007',
        text: [
          'Hi Jamie Taylor,',
          '',
          'Thank you for your order RLY-2026-000042.',
          'Your invoice INV-2026-000007 is attached as a PDF.',
          '',
          unpaidInvoice.seller.name,
        ].join('\n'),
        attachments: [
          {
            filename: 'INV-2026-000007.pdf',
            content: pdf,
            contentType: 'application/pdf',
          },
        ],
      });
    },
  );

  it.each([true, false])(
    'sends a cancellation notice and PDF without a payment claim for paid=%s',
    async (paid) => {
      const payments = paid ? makeInvoiceRecord().order.payments : [];
      const cancelledInvoice = toInvoiceResponse(
        makeInvoiceRecord({}, { status: 'cancelled', payments }),
      );
      expect(cancelledInvoice.paid).toBe(paid);
      const transport = { sendMail: vi.fn().mockResolvedValue({}) };

      await new InvoiceMailer(transport as never, config).send(
        cancelledInvoice,
        pdf,
      );

      expect(transport.sendMail).toHaveBeenCalledExactlyOnceWith({
        from: 'RALLY <no-reply@rally.store>',
        to: 'jamie@rally.store',
        subject: 'Your RALLY invoice INV-2026-000007 (order cancelled)',
        text: [
          'Hi Jamie Taylor,',
          '',
          'Order RLY-2026-000042 was cancelled.',
          'Your invoice INV-2026-000007 is attached as a PDF.',
          '',
          cancelledInvoice.seller.name,
        ].join('\n'),
        attachments: [
          {
            filename: 'INV-2026-000007.pdf',
            content: pdf,
            contentType: 'application/pdf',
          },
        ],
      });
    },
  );

  it('lets the error of the mail server through, for the service to record', async () => {
    const transport = {
      sendMail: vi.fn().mockRejectedValue(new Error('refused')),
    };

    await expect(
      new InvoiceMailer(transport as never, config).send(invoice, pdf),
    ).rejects.toThrow('refused');
  });
});
