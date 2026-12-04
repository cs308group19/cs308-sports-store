import { BadRequestException } from '@nestjs/common';
import { HEADERS_METADATA } from '@nestjs/common/constants.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ROLES_KEY } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { StaffReviewsController } from './staff-reviews.controller.js';
import type { ReviewsService } from './reviews.service.js';

/**
 * SCRUM-60. Unit tests for the product manager's comment queue (SCRUM-33): only product
 * managers reach it, it lists only pending comments, and an approval or rejection is recorded
 * under the manager who made it.
 */
const MANAGER = { id: 'b6a1c2d3-0000-4000-8000-000000000001' } as AuthUser;

function setup() {
  const reviews = {
    listPending: vi.fn(async () => [{ id: 4, comment: 'Great grip' }]),
    moderate: vi.fn(async () => ({ id: 4, commentStatus: 'approved' })),
  };
  const controller = new StaffReviewsController(
    reviews as unknown as ReviewsService,
  );
  return { reviews, controller };
}

describe('StaffReviewsController (SCRUM-60)', () => {
  it('is open to product managers only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, StaffReviewsController)).toEqual([
      UserRole.product_manager,
    ]);
  });

  it('never lets a browser or proxy cache the queue', () => {
    const list = Object.getOwnPropertyDescriptor(
      StaffReviewsController.prototype,
      'list',
    )?.value as object;
    expect(Reflect.getMetadata(HEADERS_METADATA, list)).toEqual([
      { name: 'Cache-Control', value: 'private, no-store' },
    ]);
  });

  it.each([undefined, 'pending'])(
    'lists the pending comments when status is %o',
    async (status) => {
      const { controller, reviews } = setup();

      await expect(controller.list(status)).resolves.toEqual([
        { id: 4, comment: 'Great grip' },
      ]);
      expect(reviews.listPending).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['approved', 'rejected', '', 'PENDING', ['pending']])(
    'refuses status %o with 400 without reading the queue',
    (status) => {
      const { controller, reviews } = setup();

      expect(() => controller.list(status)).toThrow(BadRequestException);
      expect(reviews.listPending).not.toHaveBeenCalled();
    },
  );

  it.each(['approved', 'rejected'] as const)(
    'records a comment as %s under the manager who decided',
    async (status) => {
      const { controller, reviews } = setup();

      await controller.moderate('4', MANAGER, { status });

      expect(reviews.moderate).toHaveBeenCalledWith(4n, MANAGER.id, status);
    },
  );

  it('keeps a review id above the safe integer range exact', async () => {
    const { controller, reviews } = setup();

    await controller.moderate('9007199254740993', MANAGER, {
      status: 'approved',
    });

    expect(reviews.moderate).toHaveBeenCalledWith(
      9007199254740993n,
      MANAGER.id,
      'approved',
    );
  });

  it.each(['0', '-3', 'abc', '1.5', ''])(
    'refuses review id %o with 400 and changes nothing',
    (id) => {
      const { controller, reviews } = setup();

      expect(() =>
        controller.moderate(id, MANAGER, { status: 'approved' }),
      ).toThrow(BadRequestException);
      expect(reviews.moderate).not.toHaveBeenCalled();
    },
  );
});
