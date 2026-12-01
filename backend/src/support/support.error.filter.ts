import {
  type ArgumentsHost,
  Catch,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';

/** The kind of failure, without the message: that can quote what a query was given. */
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? `${error.name} (${code})` : error.name;
}

/**
 * Runs `then` once what is left of an upload has arrived. An answer sent before that closes the
 * connection of some clients and proxies while they are still sending, and they report a network
 * error instead of the answer.
 */
function afterUpload(request: Request | undefined, then: () => void) {
  if (
    !request?.is?.('multipart/*') ||
    request.readableEnded ||
    request.destroyed
  ) {
    then();
    return;
  }
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    then();
  };
  // "close" also comes when the sender gives up.
  request.once('end', finish).once('close', finish).once('error', finish);
  // The rest of the files is read and thrown away.
  request.resume();
}

/**
 * Support requests carry message bodies, email addresses, tokens and file names, and none of them
 * may reach the logs. Nest logs an unexpected error with its message, and a database error's
 * message can include the values of the query, so the support routes log only what kind of error
 * it was.
 */
@Catch()
export class SupportErrorFilter extends BaseExceptionFilter {
  private readonly log = new Logger('Support');

  override catch(exception: unknown, host: ArgumentsHost): void {
    let answer = exception;
    if (!(exception instanceof HttpException)) {
      this.log.error(`Support request failed: ${describeFailure(exception)}`);
      answer = new InternalServerErrorException();
    }
    afterUpload(host.switchToHttp().getRequest<Request>(), () =>
      super.catch(answer, host),
    );
  }
}
