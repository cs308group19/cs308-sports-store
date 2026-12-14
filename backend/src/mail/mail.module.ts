import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createMailTransport, MAIL_TRANSPORT } from './mail.transport.js';

/** The shared SMTP transport for store emails. */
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
