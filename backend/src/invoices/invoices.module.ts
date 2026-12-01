import { Module } from '@nestjs/common';
import { InvoiceMailer } from './invoice.mailer.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';

/** SCRUM-25 and SCRUM-26. Invoice on screen, as a PDF, and by email. */
@Module({
  controllers: [InvoicesController],
  providers: [InvoicesService, InvoiceMailer],
  exports: [InvoicesService],
})
export class InvoicesModule {}
