import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Patch,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { catalogueId, parseId } from '../common/id.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Roles(UserRole.customer)
@Controller('me/notifications')
export class DiscountNoticesController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get('discounts')
  @Header('Cache-Control', 'private, no-store')
  async list(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.notification.findMany({
      where: { userId: user.id, type: 'discount' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        title: true,
        body: true,
        isRead: true,
        createdAt: true,
        product: { select: { id: true, isActive: true } },
      },
    });
    return rows.map(({ id, product, ...notice }) => ({
      ...notice,
      id: id.toString(),
      productId: product?.isActive ? catalogueId(product.id) : null,
    }));
  }

  @Patch('discounts/:noticeId/read')
  @Header('Cache-Control', 'private, no-store')
  async markRead(
    @CurrentUser() user: AuthUser,
    @Param('noticeId') noticeId: string,
  ) {
    const { count } = await this.prisma.notification.updateMany({
      where: {
        id: parseId(noticeId, 'notification id'),
        userId: user.id,
        type: 'discount',
      },
      data: { isRead: true },
    });
    if (count === 0) throw new NotFoundException('Notification not found.');
    return { read: true };
  }
}
