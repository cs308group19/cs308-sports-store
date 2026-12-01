import {
  type ArgumentsHost,
  Catch,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/** The kind of failure, without the message: that can quote what a query was given. */
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? `${error.name} (${code})` : error.name;
}

/**
 * Support requests carry message bodies, email addresses and tokens, and none of them may reach
 * the logs. Nest logs an unexpected error with its message, and a database error's message can
 * include the values of the query, so the support routes log only what kind of error it was.
 */
@Catch()
export class SupportErrorFilter extends BaseExceptionFilter {
  private readonly log = new Logger('Support');

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HttpException) {
      super.catch(exception, host);
      return;
    }
    this.log.error(`Support request failed: ${describeFailure(exception)}`);
    super.catch(new InternalServerErrorException(), host);
  }
}
