import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import type { MailTransport } from '../mail/mail.transport.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { WishlistDiscountMailer } from './wishlist-discount.mailer.js';

const from = 'RALLY Test <test@example.invalid>';
const owner = {
  id: 1n,
  email: 'owner@example.invalid',
  title: 'Ball',
  body: 'Discounted price when sent: $80.00',
};
const other = { ...owner, id: 2n, email: 'other@example.invalid' };

function setup() {
  const sendMail = vi.fn().mockResolvedValue({ accepted: [other.email] });
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const mailer = new WishlistDiscountMailer(
    { sendMail } as MailTransport,
    new ConfigService<Env, true>({ MAIL_FROM: from }),
    { notification: { updateMany } } as unknown as PrismaService,
  );
  return { mailer, sendMail, updateMany };
}

it('sends one plain-text email per notice and marks each only after SMTP acceptance', async () => {
  const { mailer, sendMail, updateMany } = setup();
  let acceptFirst!: (result: { accepted: string[] }) => void;
  const first = new Promise<{ accepted: string[] }>((resolve) => {
    acceptFirst = resolve;
  });
  sendMail.mockReturnValueOnce(first);
  mailer.enqueue([owner]);
  mailer.enqueue([other]);
  await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
  expect(updateMany).not.toHaveBeenCalled();
  expect(sendMail).toHaveBeenNthCalledWith(1, {
    from,
    to: { name: '', address: owner.email },
    subject: 'RALLY wishlist discount',
    text: 'Ball\n\nDiscounted price when sent: $80.00',
  });

  acceptFirst({ accepted: [owner.email] });
  await vi.waitFor(() => expect(updateMany).toHaveBeenCalledTimes(2));
  expect(sendMail).toHaveBeenCalledTimes(2);
  expect(sendMail.mock.calls[1][0].to).toEqual({
    name: '',
    address: other.email,
  });
  expect(updateMany).toHaveBeenNthCalledWith(1, {
    where: { id: owner.id, emailedAt: null },
    data: { emailedAt: expect.any(Date) },
  });
  expect(updateMany).toHaveBeenNthCalledWith(2, {
    where: { id: other.id, emailedAt: null },
    data: { emailedAt: expect.any(Date) },
  });
});

it('does not mark rejected emails or retry an ambiguous send or mark failure', async () => {
  const { mailer, sendMail, updateMany } = setup();
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  try {
    sendMail
      .mockRejectedValueOnce(new Error(owner.email))
      .mockResolvedValueOnce({ accepted: [] });
    updateMany.mockRejectedValueOnce(new Error(other.email));
    const accepted = { ...other, id: 3n };
    const next = { ...other, id: 4n };
    mailer.enqueue([owner, other, accepted, next]);

    await vi.waitFor(() => expect(updateMany).toHaveBeenCalledTimes(2));
    expect(sendMail).toHaveBeenCalledTimes(4);
    expect(updateMany.mock.calls.map(([args]) => args.where.id)).toEqual([
      3n,
      4n,
    ]);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('@example.invalid');
  } finally {
    warn.mockRestore();
  }
});
