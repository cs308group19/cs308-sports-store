import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { MAIL_TRANSPORT, type MailTransport } from '../mail/mail.transport.js';
import { describeFailure } from './support.error.filter.js';
import { GuestLinks } from './support.link.js';

/**
 * SCRUM-116. The two emails a guest gets, each with the private link to that one request.
 *
 * They go to whatever address was typed into the form, which may not be the sender's. So they
 * repeat nothing a visitor wrote: no name and no message. Otherwise anyone could have the store
 * send their words to a stranger.
 */
@Injectable()
export class SupportMailer {
  private readonly logger = new Logger('Support');

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(GuestLinks) private readonly links: GuestLinks,
  ) {}

  /** Resolves to false when the mail server did not take it. Never throws. */
  requestReceived(id: bigint, to: string): Promise<boolean> {
    return this.send(id, to, `We got your request #${id}`, [
      `We got your support request #${id}. Our team will answer in the chat on our site.`,
      '',
      'Open your request:',
    ]);
  }

  /** `agent` is the agent's first name. Resolves to false when sending failed. */
  agentReplied(id: bigint, to: string, agent: string): Promise<boolean> {
    return this.send(id, to, `An agent replied to request #${id}`, [
      `${agent} replied to your support request #${id}.`,
      '',
      'Read it and answer:',
    ]);
  }

  private async send(
    id: bigint,
    to: string,
    subject: string,
    opening: string[],
  ): Promise<boolean> {
    try {
      await this.transport.sendMail({
        from: this.config.get('MAIL_FROM', { infer: true }),
        to,
        subject,
        text: [
          'Hi,',
          '',
          ...opening,
          this.links.url(id),
          '',
          'The link opens only this request. Anyone who has it can read and answer it, so keep it',
          'to yourself. It stops working 30 days after the request is closed.',
          '',
          "If you didn't ask us for help, you can ignore this email.",
          '',
          'RALLY Sports',
        ].join('\n'),
      });
      return true;
    } catch (error) {
      // A mail server's error message can name the recipient: log the kind of failure only.
      this.logger.warn(
        `The email for support request ${id} was not sent: ${describeFailure(error)}`,
      );
      return false;
    }
  }
}
