import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { MAIL_TRANSPORT, type MailTransport } from '../mail/mail.transport.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface WishlistDiscountEmail {
  id: bigint;
  email: string;
  title: string;
  body: string;
}

@Injectable()
export class WishlistDiscountMailer {
  private readonly logger = new Logger(WishlistDiscountMailer.name);
  // Serialize all batches so simultaneous pricing requests share one SMTP worker.
  private pending = Promise.resolve();

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  enqueue(notices: readonly WishlistDiscountEmail[]): void {
    if (notices.length === 0) return;
    this.pending = this.pending.then(async () => {
      for (const notice of notices) await this.sendOne(notice);
    });
  }

  private async sendOne(notice: WishlistDiscountEmail): Promise<void> {
    try {
      const result: { accepted?: unknown } | undefined =
        await this.transport.sendMail({
          from: this.config.get('MAIL_FROM', { infer: true }),
          to: { name: '', address: notice.email },
          subject: 'RALLY wishlist discount',
          text: `${notice.title}\n\n${notice.body}`,
        });
      if (!Array.isArray(result?.accepted) || result.accepted.length !== 1) {
        this.logger.warn(
          'The mail server did not accept a wishlist discount email.',
        );
        return;
      }
    } catch {
      this.logger.warn('Could not send a wishlist discount email.');
      return;
    }

    try {
      await this.prisma.notification.updateMany({
        where: { id: notice.id, emailedAt: null },
        data: { emailedAt: new Date() },
      });
    } catch {
      this.logger.warn(
        'Could not record acceptance of a wishlist discount email.',
      );
    }
  }
}
