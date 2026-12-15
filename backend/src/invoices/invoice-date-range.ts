import { BadRequestException } from '@nestjs/common';

function parseDay(value: unknown, name: string): string {
  const message = `${name} must be a valid date in YYYY-MM-DD format.`;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(message);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value ||
    date.getUTCFullYear() === 0
  ) {
    throw new BadRequestException(message);
  }
  return value;
}

export function invoiceDateRange(startDate: unknown, endDate: unknown) {
  const start = parseDay(startDate, 'Start date');
  const end = parseDay(endDate, 'End date');
  if (end < start) {
    throw new BadRequestException(
      'End date must be on or after the start date.',
    );
  }
  return { start, end };
}
