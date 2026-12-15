import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { toProductDetail } from './product-detail.mapper.js';
import { PRODUCT_SUMMARY_SELECT } from './product.select.js';
import type { ProductDetailResponse } from './product-detail.types.js';

/** How many recently published comments the detail page shows. */
export const DETAIL_COMMENT_LIMIT = 20;

@Injectable()
export class ProductDetailService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findById(id: bigint): Promise<ProductDetailResponse> {
    const row = await this.prisma.product.findFirst({
      // Products removed by a product manager are hidden from customers.
      where: { id, isActive: true },
      select: {
        ...PRODUCT_SUMMARY_SELECT,
        images: {
          orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            thumbUrl: true,
            cardUrl: true,
            fullUrl: true,
            altText: true,
            sortOrder: true,
            isPrimary: true,
            width: true,
            height: true,
            sizeBytes: true,
          },
        },
        reviews: {
          where: { commentStatus: 'approved', comment: { not: null } },
          orderBy: [
            { moderatedAt: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'desc' },
            { id: 'desc' },
          ],
          take: DETAIL_COMMENT_LIMIT,
          select: {
            id: true,
            rating: true,
            comment: true,
            commentStatus: true,
            createdAt: true,
            moderatedAt: true,
            user: { select: { fullName: true } },
          },
        },
      },
    });

    if (!row) throw new NotFoundException('Product not found.');
    return toProductDetail(row);
  }
}
