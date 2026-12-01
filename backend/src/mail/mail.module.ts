import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createMailTransport, MAIL_TRANSPORT } from './mail.transport.js';

/** The one SMTP transport the store's emails go through (invoices and live support). */
@Global()
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: createMailTransport,
    },
  ],
  exports: [MAIL_TRANSPORT],
})
export class MailModule {}
