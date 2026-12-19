import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module.js';
import { OrderCancelController } from './order-cancel.controller.js';
import { OrderCancelService } from './order-cancel.service.js';
import { OrderHistoryController } from './order-history.controller.js';
import { OrderHistoryService } from './order-history.service.js';

/** SCRUM-27 and SCRUM-44. The customer's order history page and cancelling an order from it. */
@Module({
  imports: [StockModule],
  controllers: [OrderHistoryController, OrderCancelController],
  providers: [OrderHistoryService, OrderCancelService],
  exports: [OrderHistoryService],
})
export class OrderHistoryModule {}
