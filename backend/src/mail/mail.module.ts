import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CustomerNoticeMailer } from './customer-notice.mailer.js';
import { createMailTransport, MAIL_TRANSPORT } from './mail.transport.js';

/**
 * The shared SMTP transport for store emails, and the one queue of order emails (cancels, refunds
 * and rejected returns) that every module enqueues to.
 */
@Global()
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: createMailTransport,
    },
    CustomerNoticeMailer,
  ],
  exports: [MAIL_TRANSPORT, CustomerNoticeMailer],
})
export class MailModule {}
