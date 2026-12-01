import { Logger } from '@nestjs/common';
import { fakeConfig } from '../../test/helpers/test-env.js';
import { GuestLinks } from './support.link.js';
import { SupportMailer } from './support.mailer.js';

describe('the support emails', () => {
  const config = fakeConfig({
    APP_URL: 'https://shop.example.com',
    MAIL_FROM: 'RALLY Sports <no-reply@rally.store>',
    SUPPORT_LINK_SECRET: 'a-support-link-secret-of-enough-length',
  });
  const links = new GuestLinks(config);
  const sendMail = vi.fn();
  const mailer = new SupportMailer({ sendMail }, config, links);
  const sent = () => sendMail.mock.calls[0][0] as Record<string, string>;

  beforeEach(() => {
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
  });

  it('confirms a new request with its private link', async () => {
    await expect(mailer.requestReceived(12n, 'gus@example.com')).resolves.toBe(
      true,
    );

    expect(sent()).toMatchObject({
      from: 'RALLY Sports <no-reply@rally.store>',
      to: 'gus@example.com',
      subject: 'We got your request #12',
    });
    expect(sent().text).toContain(
      `https://shop.example.com/support/requests/12?t=${links.sign(12n)}`,
    );
    expect(sent().text).toContain('30 days after the request is closed');
  });

  it('says who replied, without the reply', async () => {
    await mailer.agentReplied(12n, 'gus@example.com', 'Sam');

    expect(sent().subject).toBe('An agent replied to request #12');
    expect(sent().text).toContain('Sam replied to your support request #12.');
    expect(sent().text).toContain(links.url(12n));
  });

  it('is plain text without attachments or HTML', async () => {
    await mailer.requestReceived(12n, 'gus@example.com');

    expect(Object.keys(sent()).sort()).toEqual([
      'from',
      'subject',
      'text',
      'to',
    ]);
  });

  it('answers false, and logs neither address nor link, when sending fails', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    sendMail.mockRejectedValue(
      Object.assign(new Error('550 gus@example.com rejected'), {
        code: 'EENVELOPE',
      }),
    );

    await expect(
      mailer.agentReplied(12n, 'gus@example.com', 'Sam'),
    ).resolves.toBe(false);

    expect(warn.mock.calls.flat().join(' ')).toBe(
      'The email for support request 12 was not sent: Error (EENVELOPE)',
    );
  });
});
