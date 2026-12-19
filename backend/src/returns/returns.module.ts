import { Module } from '@nestjs/common';
import { CustomerReturnsController } from './customer-returns.controller.js';
import { ReturnRequestsService } from './return-requests.service.js';

/** SCRUM-45. Return requests for delivered products. */
@Module({
  controllers: [CustomerReturnsController],
  providers: [ReturnRequestsService],
})
export class ReturnsModule {}
