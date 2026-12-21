import { ConflictException, HttpException } from '@nestjs/common';

export const WRITE_CONFLICT_MESSAGE =
  'This was changed by someone else at the same moment. Refresh and try again.';

/** PostgreSQL's codes for a deadlock (40P01) and a serialization failure (40001). */
const CONFLICT_DATABASE_CODES = ['40P01', '40001'];

/**
 * How PostgreSQL and Prisma write a conflict in an error message. Only these exact forms count, so
 * an unrelated error that mentions order 140001 is not taken for a conflict.
 */
const CONFLICT_MESSAGE_PARTS = [
  'Code: `40P01`',
  'Code: `40001`',
  'deadlock detected',
  'could not serialize access',
];

/** The parts of a Prisma or driver error where the codes can be found. */
interface ErrorLike {
  code?: unknown;
  message?: unknown;
  meta?: {
    code?: unknown;
    driverAdapterError?: { cause?: { originalCode?: unknown } };
  };
  cause?: { code?: unknown; originalCode?: unknown };
}

/**
 * Whether PostgreSQL stopped a transaction because another request changed the same rows at the
 * same moment. On PostgreSQL 17 with @prisma/adapter-pg a deadlock arrives as Prisma code P2034,
 * with 40P01 in meta.driverAdapterError.cause.originalCode; the other places are checked too.
 * A timeout (P2028), a database that is down and every other error are not write conflicts.
 */
export function isWriteConflict(error: unknown): boolean {
  if (error instanceof HttpException) return false;
  if (typeof error !== 'object' || error === null) return false;
  const { code, message, meta, cause } = error as ErrorLike;
  if (code === 'P2034') return true;
  const databaseCodes = [
    meta?.code,
    meta?.driverAdapterError?.cause?.originalCode,
    cause?.code,
    cause?.originalCode,
  ];
  if (
    databaseCodes.some((value) =>
      CONFLICT_DATABASE_CODES.includes(value as string),
    )
  ) {
    return true;
  }
  return (
    typeof message === 'string' &&
    CONFLICT_MESSAGE_PARTS.some((part) => message.includes(part))
  );
}

/**
 * Runs a write transaction. If PostgreSQL stops it because of a write conflict, the customer or
 * manager gets a 409 they can act on instead of a 500. Every other error passes through unchanged.
 */
export async function answerWriteConflictWith409<T>(
  transaction: () => Promise<T>,
): Promise<T> {
  try {
    return await transaction();
  } catch (error) {
    if (isWriteConflict(error)) {
      throw new ConflictException(WRITE_CONFLICT_MESSAGE);
    }
    throw error;
  }
}
