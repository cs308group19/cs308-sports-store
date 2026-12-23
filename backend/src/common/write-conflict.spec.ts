import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  answerWriteConflictWith409,
  isWriteConflict,
  WRITE_CONFLICT_MESSAGE,
} from './write-conflict.js';

/** SCRUM-46. Two requests that change the same rows at once get a 409, not a 500. */
describe('answerWriteConflictWith409', () => {
  /** The deadlock exactly as PostgreSQL 17 and @prisma/adapter-pg reported it in the database test. */
  const deadlock = new Prisma.PrismaClientKnownRequestError(
    'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
    {
      code: 'P2034',
      clientVersion: '7.10.1',
      meta: {
        modelName: 'Notification',
        driverAdapterError: {
          name: 'DriverAdapterError',
          cause: {
            originalCode: '40P01',
            originalMessage: 'deadlock detected',
            kind: 'TransactionWriteConflict',
          },
        },
      },
    },
  );

  const fails = (error: unknown) => () => Promise.reject(error);

  it('passes the result through when nothing goes wrong', async () => {
    await expect(
      answerWriteConflictWith409(() => Promise.resolve(7)),
    ).resolves.toBe(7);
  });

  it.each([
    ['the deadlock seen on PostgreSQL (P2034)', deadlock],
    ['Prisma code P2034 alone', { code: 'P2034' }],
    ['40P01 in meta.code', { code: 'P2010', meta: { code: '40P01' } }],
    ['40001 in meta.code', { code: 'P2010', meta: { code: '40001' } }],
    [
      '40001 in meta.driverAdapterError.cause.originalCode',
      { meta: { driverAdapterError: { cause: { originalCode: '40001' } } } },
    ],
    ['40P01 in cause.code', { cause: { code: '40P01' } }],
    ['40001 in cause.originalCode', { cause: { originalCode: '40001' } }],
    [
      '40P01 in the message',
      new Error('Raw query failed. Code: `40P01`. Message: deadlock detected'),
    ],
    ['40001 in the message', new Error('could not serialize access (40001)')],
  ])('answers 409 to %s', async (_case, error) => {
    expect(isWriteConflict(error)).toBe(true);
    const run = answerWriteConflictWith409(fails(error));
    await expect(run).rejects.toBeInstanceOf(ConflictException);
    await expect(run).rejects.toThrow(WRITE_CONFLICT_MESSAGE);
  });

  it.each([
    [
      'a transaction timeout (P2028)',
      new Prisma.PrismaClientKnownRequestError('Transaction API error', {
        code: 'P2028',
        clientVersion: '7.10.1',
      }),
    ],
    ['a database that is down', new Error("Can't reach database server")],
    ['a unique violation', { code: 'P2002', meta: { code: '23505' } }],
    ['a 404 of the service', new NotFoundException('Order not found.')],
    // A code inside a 400 message is the customer's input, not a database conflict.
    [
      'a 400 that happens to contain 40001',
      new BadRequestException('Item 40001 is not part of this order.'),
    ],
    [
      'a 409 of the service',
      new ConflictException('This return was rejected.'),
    ],
    ['a value that is not an object', 'disk full'],
    // The digits alone are not a conflict: only the forms PostgreSQL and Prisma write.
    [
      'a duplicate key whose value is 40001',
      new Error('Key (id)=(40001) already exists.'),
    ],
    [
      'an error about order 140001',
      new Error('Order 140001 could not be read'),
    ],
  ])('passes %s through unchanged', async (_case, error) => {
    expect(isWriteConflict(error)).toBe(false);
    await expect(answerWriteConflictWith409(fails(error))).rejects.toBe(error);
  });
});
