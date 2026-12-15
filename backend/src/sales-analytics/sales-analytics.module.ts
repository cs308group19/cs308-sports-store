import { Module } from '@nestjs/common';
import { SalesAnalyticsController } from './sales-analytics.controller.js';
import { SalesAnalyticsService } from './sales-analytics.service.js';

@Module({
  controllers: [SalesAnalyticsController],
  providers: [SalesAnalyticsService],
})
export class SalesAnalyticsModule {}
