import { Module } from '@nestjs/common';
import { InvoiceMailer } from './invoice.mailer.js';
import { InvoicesController } from './invoices.controller.js';
import {
  DEFAULT_INVOICE_RETRY_DELAYS,
  INVOICE_RETRY_DELAYS,
  InvoicesService,
} from './invoices.service.js';
import { StaffInvoicesController } from './staff-invoices.controller.js';

/** Invoices on screen, as a PDF, and by email. */
@Module({
  controllers: [InvoicesController, StaffInvoicesController],
  providers: [
    InvoicesService,
    InvoiceMailer,
    { provide: INVOICE_RETRY_DELAYS, useValue: DEFAULT_INVOICE_RETRY_DELAYS },
  ],
  exports: [InvoicesService],
})
export class InvoicesModule {}
