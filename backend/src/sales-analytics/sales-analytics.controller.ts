import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  Query,
} from '@nestjs/common';
import { IsString } from 'class-validator';
import { Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { SalesAnalyticsService } from './sales-analytics.service.js';

class SalesDateRangeDto {
  @IsString()
  from!: string;

  @IsString()
  to!: string;
}

function isCalendarDate(value: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return (
    !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}

@Controller('staff/sales-analytics')
@Roles(UserRole.sales_manager)
export class SalesAnalyticsController {
  constructor(
    @Inject(SalesAnalyticsService)
    private readonly analytics: SalesAnalyticsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  report(@Query() { from, to }: SalesDateRangeDto) {
    if (!isCalendarDate(from) || !isCalendarDate(to)) {
      throw new BadRequestException(
        'Use valid calendar dates in YYYY-MM-DD format.',
      );
    }
    if (from > to) {
      throw new BadRequestException(
        'The start date must be on or before the end date.',
      );
    }
    return this.analytics.report(from, to);
  }
}
