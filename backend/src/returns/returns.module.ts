import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module.js';
import { CustomerReturnsController } from './customer-returns.controller.js';
import { RefundApprovalService } from './refund-approval.service.js';
import { ReturnRequestsService } from './return-requests.service.js';
import { StaffReturnsController } from './staff-returns.controller.js';

/** SCRUM-45 and SCRUM-46. Return requests for delivered products and their refund approval. */
@Module({
  imports: [StockModule],
  controllers: [CustomerReturnsController, StaffReturnsController],
  providers: [ReturnRequestsService, RefundApprovalService],
})
export class ReturnsModule {}
