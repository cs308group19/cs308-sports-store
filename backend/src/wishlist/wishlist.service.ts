import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toProductSummary } from '../products/product-detail.mapper.js';
import { PRODUCT_SUMMARY_SELECT } from '../products/product.select.js';

@Injectable()
export class WishlistService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const rows = await this.prisma.wishlistItem.findMany({
      where: { userId, product: { isActive: true } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { product: { select: PRODUCT_SUMMARY_SELECT } },
    });
    return rows.map(({ product }) => toProductSummary(product));
  }

  async save(userId: string, productId: bigint) {
    const count = await this.saveActiveProducts(userId, [productId]);
    if (count === 0) throw new NotFoundException('Product not found.');
    return this.list(userId);
  }

  async merge(userId: string, productIds: bigint[]) {
    await this.saveActiveProducts(userId, productIds);
    return this.list(userId);
  }

  async remove(userId: string, productId: bigint) {
    await this.prisma.$transaction(
      async (tx) => {
        // A save/remove and a discount update serialize on the product row.
        await tx.$queryRaw`
          SELECT id FROM public.products WHERE id = ${productId} FOR SHARE
        `;
        await tx.wishlistItem.deleteMany({ where: { userId, productId } });
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
    return this.list(userId);
  }

  private async saveActiveProducts(userId: string, productIds: bigint[]) {
    if (productIds.length === 0) return 0;
    return this.prisma.$transaction(
      async (tx) => {
        const products = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM public.products
          WHERE id IN (${Prisma.join(productIds)}) AND is_active
          ORDER BY id FOR SHARE
        `;
        if (products.length > 0) {
          await tx.wishlistItem.createMany({
            data: products.map(({ id: productId }) => ({ userId, productId })),
            skipDuplicates: true,
          });
        }
        return products.length;
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
  }
}
