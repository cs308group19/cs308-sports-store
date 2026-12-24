import { Module } from '@nestjs/common';
import { StockService } from './stock.service.js';

/** SCRUM-44 and SCRUM-46. Shared by the order cancel and the refund approval. */
@Module({
  providers: [StockService],
  exports: [StockService],
})
export class StockModule {}
