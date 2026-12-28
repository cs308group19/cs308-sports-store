import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { cartLineKey } from '../cart/cart.types.js';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TaxIdRequiredException } from './checkout-errors.js';
import { checkoutTotals, priceOrderItem } from './checkout-totals.js';
import type { ReviewedCartDto } from './checkout.dto.js';
import { isSameName } from './person-name.js';

const CART_CHANGED = 'Your cart or prices have changed.';
const UNAVAILABLE =
  'An item in your cart is no longer available in the requested quantity.';

interface DeliveryDetails {
  deliveryRecipient: string;
  deliveryAddress: string;
}

interface ApprovedCard {
  cardBrand: string;
  cardLast4: string;
}

export interface CheckoutResponse {
  orderId: string;
  orderNumber: string;
  invoiceId: string;
}

@Injectable()
export class CheckoutService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FieldEncryptionService)
    private readonly encryption: FieldEncryptionService,
  ) {}

  async placeOrder(
    userId: string,
    delivery: DeliveryDetails,
    card: ApprovedCard,
    reviewedCart: ReviewedCartDto,
    taxId?: string,
    homeAddress?: string,
  ): Promise<CheckoutResponse> {
    const reference = randomBytes(8).toString('hex').toUpperCase();
    const orderNumber = `RLY-${reference}`;
    const reviewedItems = new Map(
      reviewedCart.items.map((item) => [
        cartLineKey(item.productId, item.variantId),
        item,
      ]),
    );

    return this.prisma.$transaction(
      async (tx) => {
        // Cart writes also lock this row. Read the items after acquiring the lock.
        const [cart] = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM public.carts WHERE user_id = ${userId}::uuid FOR UPDATE`;
        const profile = await tx.profile.findUniqueOrThrow({
          where: { id: userId },
          select: { taxIdEncrypted: true, homeAddress: true, fullName: true },
        });
        if (profile.taxIdEncrypted === null && taxId === undefined) {
          throw new TaxIdRequiredException();
        }
        if (!cart) throw new ConflictException('Your cart is empty.');
        const savedAddress = profile.homeAddress?.trim();
        // A gift goes to someone else's address: never save that one as the customer's own.
        const ownAddress =
          homeAddress ??
          (isSameName(delivery.deliveryRecipient, profile.fullName)
            ? delivery.deliveryAddress
            : undefined);

        const cartItems = await tx.cartItem.findMany({
          where: { cartId: cart.id, product: { isActive: true } },
          select: { productId: true, quantity: true, variantId: true },
          orderBy: [{ productId: 'asc' }, { variantId: 'asc' }],
        });
        if (cartItems.length === 0) {
          throw new ConflictException('Your cart is empty.');
        }
        if (
          reviewedItems.size !== reviewedCart.items.length ||
          reviewedItems.size !== cartItems.length ||
          cartItems.some(
            ({ productId, variantId, quantity }) =>
              reviewedItems.get(
                cartLineKey(productId.toString(), variantId?.toString()),
              )?.quantity !== quantity,
          )
        ) {
          throw new ConflictException(CART_CHANGED);
        }

        const lines = [];
        // A consistent product lock order lets different carts share products safely.
        for (const { productId, variantId, quantity } of cartItems) {
          const key = cartLineKey(productId.toString(), variantId?.toString());
          const [product] = await tx.product.updateManyAndReturn({
            where: {
              id: productId,
              isActive: true,
              ...(variantId
                ? {}
                : {
                    stockQuantity: { gte: quantity },
                    variants: { none: { size: { not: null } } },
                  }),
            },
            data: {
              ...(variantId ? {} : { stockQuantity: { decrement: quantity } }),
              popularity: { increment: quantity },
            },
            select: {
              name: true,
              model: true,
              imageUrl: true,
              price: true,
              discountRate: true,
              cost: true,
            },
          });
          if (!product) throw new ConflictException(UNAVAILABLE);

          let productSize: string | undefined;
          if (variantId) {
            const [variant] = await tx.productVariant.updateManyAndReturn({
              where: {
                id: variantId,
                productId,
                size: { not: null },
                stockQuantity: { gte: quantity },
              },
              data: { stockQuantity: { decrement: quantity } },
              select: { size: true },
            });
            if (!variant?.size) throw new ConflictException(UNAVAILABLE);
            productSize = variant.size;
          }
          const price = priceOrderItem(
            product.price,
            product.discountRate,
            quantity,
          );
          if (price.lineCents !== reviewedItems.get(key)?.lineTotalCents) {
            throw new ConflictException(CART_CHANGED);
          }
          lines.push({
            productId,
            quantity,
            productName: product.name,
            productModel: product.model,
            productImageUrl: product.imageUrl ?? null,
            ...(variantId ? { variantId, productSize } : {}),
            // Halve the paid unit price in cents so a half-cent rounds up.
            unitCost:
              product.cost ??
              Math.round(Math.round(price.unitPricePaid * 100) / 2) / 100,
            ...price,
          });
        }

        const totals = checkoutTotals(lines);
        if (Math.round(totals.totalAmount * 100) !== reviewedCart.totalCents) {
          throw new ConflictException(CART_CHANGED);
        }
        const order = await tx.order.create({
          data: {
            userId,
            orderNumber,
            status: 'processing',
            ...delivery,
            ...totals,
          },
          select: { id: true },
        });
        const deliveries = [];
        for (const [
          index,
          { lineCents, listCents: _listCents, ...line },
        ] of lines.entries()) {
          const lineTotal = lineCents / 100;
          const item = await tx.orderItem.create({
            data: { orderId: order.id, ...line, lineTotal },
            select: { id: true },
          });
          deliveries.push({
            deliveryNumber: `DLV-${reference}-${index + 1}`,
            orderId: order.id,
            orderItemId: item.id,
            customerId: userId,
            productId: line.productId,
            quantity: line.quantity,
            totalPrice: lineTotal,
            deliveryAddress: delivery.deliveryAddress,
            status: 'processing' as const,
          });
        }
        await tx.delivery.createMany({ data: deliveries });
        await tx.payment.create({
          data: {
            orderId: order.id,
            status: 'succeeded',
            amount: totals.totalAmount,
            ...card,
            transactionRef: `TXN-${reference}`,
            processedAt: new Date(),
          },
        });
        const invoice = await tx.invoice.create({
          data: {
            invoiceNumber: `INV-${reference}`,
            orderId: order.id,
            userId,
            // The customer pays, also when the parcel goes to someone else. Requirement 17: an
            // invoice is sensitive, so who it is billed to is encrypted.
            billedToName: this.encryption.encrypt(profile.fullName),
            billedToAddress: this.encryption.encrypt(
              savedAddress || ownAddress || delivery.deliveryAddress,
            ),
            subtotal: totals.subtotal,
            deliveryFee: totals.deliveryFee,
            taxAmount: totals.taxAmount,
            totalAmount: totals.totalAmount,
            emailStatus: 'pending',
          },
          select: { id: true },
        });
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        await tx.cart.update({
          where: { id: cart.id },
          data: { updatedAt: new Date() },
        });

        // Only fill missing details. A profile edit during checkout takes precedence.
        if (profile.taxIdEncrypted === null && taxId !== undefined) {
          await tx.profile.updateMany({
            where: { id: userId, taxIdEncrypted: null },
            data: { taxIdEncrypted: this.encryption.encrypt(taxId) },
          });
        }
        if (!savedAddress && ownAddress) {
          await tx.profile.updateMany({
            where: { id: userId, homeAddress: profile.homeAddress },
            data: { homeAddress: ownAddress },
          });
        }

        return {
          orderId: order.id.toString(),
          orderNumber,
          invoiceId: invoice.id.toString(),
        };
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
  }
}
