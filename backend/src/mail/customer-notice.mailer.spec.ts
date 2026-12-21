import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { customerEmail } from './customer-emails.js';
import {
  type CustomerNoticeEmail,
  CustomerNoticeMailer,
} from './customer-notice.mailer.js';
import { renderEmailHtml, renderEmailText } from './email-layout.js';
import type { MailTransport } from './mail.transport.js';

/** SCRUM-44 and SCRUM-46. Order emails go out after the commit and are recorded once. */
describe('CustomerNoticeMailer', () => {
  const from = 'RALLY Test <test@example.invalid>';
  const appUrl = 'https://shop.rally.test';
  const cancelled: CustomerNoticeEmail = {
    to: 'buyer@example.invalid',
    name: 'Jamie Doe',
    content: {
      kind: 'cancel',
      orderNumber: 'RLY-1',
      fullName: 'Jamie Doe',
      refunded: true,
      paymentTaken: true,
      card: { brand: 'Visa', last4: '4242' },
      cancelledAt: '2026-12-19T10:00:00.000Z',
      items: [{ productName: 'Ball', quantity: 1, lineTotal: '20.00' }],
      subtotal: '20.00',
      deliveryFee: '8.00',
      taxAmount: '1.60',
      totalAmount: '29.60',
    },
    notificationId: 7n,
  };

  function setup() {
    const sendMail = vi
      .fn()
      .mockImplementation(({ to }: { to: { address: string } }) =>
        Promise.resolve({ accepted: [to.address] }),
      );
    const markNotification = vi.fn().mockResolvedValue({ count: 1 });
    const markRefund = vi.fn().mockResolvedValue({ count: 1 });
    const mailer = new CustomerNoticeMailer(
      { sendMail } as MailTransport,
      new ConfigService<Env, true>({ MAIL_FROM: from, APP_URL: appUrl }),
      {
        notification: { updateMany: markNotification },
        refund: { updateMany: markRefund },
      } as unknown as PrismaService,
    );
    return { mailer, sendMail, markNotification, markRefund };
  }

  it('sends a text and HTML email to the customer by name and records the sent time only if none is set yet', async () => {
    const { mailer, sendMail, markNotification, markRefund } = setup();
    mailer.enqueue(cancelled);
    await mailer.idle();

    const parts = customerEmail(cancelled.content);
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      from,
      to: { name: 'Jamie Doe', address: cancelled.to },
      subject: 'Your RALLY order RLY-1 has been cancelled',
      text: renderEmailText(parts, appUrl),
      html: renderEmailHtml(parts, appUrl),
    });
    const [{ text, html }] = sendMail.mock.calls[0];
    expect(text).toContain('Total: $29.60');
    expect(text).toContain('My orders: https://shop.rally.test/orders');
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('href="https://shop.rally.test/orders"');
    expect(markNotification).toHaveBeenCalledExactlyOnceWith({
      where: { id: 7n, emailedAt: null },
      data: { emailedAt: expect.any(Date) },
    });
    expect(markRefund).not.toHaveBeenCalled();
  });

  it('records a refund email on the refund too, with the same time', async () => {
    const { mailer, markNotification, markRefund } = setup();
    mailer.enqueue({ ...cancelled, refundId: 3n });
    await mailer.idle();

    expect(markRefund).toHaveBeenCalledExactlyOnceWith({
      where: { id: 3n, notifiedAt: null },
      data: { notifiedAt: expect.any(Date) },
    });
    expect(markRefund.mock.calls[0][0].data.notifiedAt).toBe(
      markNotification.mock.calls[0][0].data.emailedAt,
    );
  });

  it('sends one email at a time, in the order they were enqueued', async () => {
    const { mailer, sendMail } = setup();
    let acceptFirst!: (result: { accepted: string[] }) => void;
    sendMail.mockReturnValueOnce(
      new Promise((resolve) => {
        acceptFirst = resolve;
      }),
    );
    mailer.enqueue(cancelled);
    mailer.enqueue({
      ...cancelled,
      to: 'second@example.invalid',
      notificationId: 8n,
    });
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));

    acceptFirst({ accepted: [cancelled.to] });
    await mailer.idle();
    expect(sendMail.mock.calls.map(([message]) => message.to.address)).toEqual([
      cancelled.to,
      'second@example.invalid',
    ]);
  });

  it.each([
    [
      'the mail server fails',
      () => Promise.reject(new Error('buyer@example.invalid')),
    ],
    [
      'the mail server does not accept the message',
      () => Promise.resolve({ accepted: [] }),
    ],
  ])('records nothing and keeps going when %s', async (_case, answer) => {
    const { mailer, sendMail, markNotification } = setup();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      sendMail.mockImplementationOnce(answer);
      mailer.enqueue(cancelled);
      mailer.enqueue({ ...cancelled, notificationId: 8n });
      await mailer.idle();

      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(markNotification).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ where: { id: 8n, emailedAt: null } }),
      );
      expect(warn.mock.calls.flat().join(' ')).not.toContain(
        '@example.invalid',
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('sends nothing when the email cannot be built, says so without personal data, and keeps going', async () => {
    const { mailer, sendMail, markNotification } = setup();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      // An amount that is not a number makes the builder throw.
      mailer.enqueue({
        ...cancelled,
        content: { ...cancelled.content, totalAmount: 'Jamie Doe' },
      } as CustomerNoticeEmail);
      mailer.enqueue({ ...cancelled, notificationId: 8n });
      await mailer.idle();

      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(markNotification).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ where: { id: 8n, emailedAt: null } }),
      );
      expect(warn).toHaveBeenCalledWith('Could not build an order email.');
      const logged = warn.mock.calls.flat().join(' ');
      expect(logged).not.toContain('@example.invalid');
      expect(logged).not.toContain('Jamie');
    } finally {
      warn.mockRestore();
    }
  });

  it('does not send again when recording the sent time fails', async () => {
    const { mailer, sendMail, markNotification } = setup();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      markNotification.mockRejectedValueOnce(new Error('database down'));
      mailer.enqueue(cancelled);
      await mailer.idle();
      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        'Could not record that an order email was sent.',
      );
    } finally {
      warn.mockRestore();
    }
  });
});
