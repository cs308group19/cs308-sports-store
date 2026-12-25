import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  cartLineKey,
  lineStock,
  type CartItem,
  type CartStore,
  MAX_QUANTITY_PER_ITEM,
  type ProductLookup,
} from './cart.types.js';

export const CART_STORE = Symbol('CART_STORE');
export const PRODUCT_LOOKUP = Symbol('PRODUCT_LOOKUP');

/**
 * SCRUM-16 and SCRUM-17. Adds and removes cart items and changes their quantity, never beyond
 * the stock, and moves a guest cart into the customer's cart at login.
 */
@Injectable()
export class CartService {
  constructor(
    @Inject(CART_STORE) private readonly store: CartStore,
    @Inject(PRODUCT_LOOKUP) private readonly products: ProductLookup,
  ) {}

  getCart(ownerKey: string): Promise<CartItem[]> {
    return this.store.load(requireOwner(ownerKey));
  }

  async addItem(
    ownerKey: string,
    productId: string,
    quantity = 1,
    variantId?: string,
  ): Promise<CartItem[]> {
    const owner = requireOwner(ownerKey);
    requireQuantity(quantity);
    const stock = await this.stockOf(productId, variantId);

    return this.store.update(owner, (items) => {
      const existing = items.find((item) =>
        isSameLine(item, productId, variantId),
      );
      const requested = (existing?.quantity ?? 0) + quantity;

      if (requested > MAX_QUANTITY_PER_ITEM) {
        throw new BadRequestException(
          `You can add at most ${MAX_QUANTITY_PER_ITEM} of one product.`,
        );
      }
      if (requested > stock) {
        throw new BadRequestException(`Only ${stock} left in stock.`);
      }

      return existing
        ? items.map((item) =>
            isSameLine(item, productId, variantId)
              ? { ...item, quantity: requested }
              : item,
          )
        : [
            ...items,
            { productId, quantity, ...(variantId ? { variantId } : {}) },
          ];
    });
  }

  /** Sets the quantity of a product that is already in the cart (the + and − buttons). */
  async updateQuantity(
    ownerKey: string,
    productId: string,
    quantity: number,
    variantId?: string,
  ): Promise<CartItem[]> {
    const owner = requireOwner(ownerKey);
    requireQuantity(quantity);
    // Looked up before the cart is locked, so the lock is held as briefly as possible.
    const stock = await this.stockOf(productId, variantId);
    if (quantity > stock) {
      throw new BadRequestException(`Only ${stock} left in stock.`);
    }

    return this.store.update(owner, (items) => {
      if (!items.some((item) => isSameLine(item, productId, variantId))) {
        throw new NotFoundException('This product is not in the cart.');
      }
      return items.map((item) =>
        isSameLine(item, productId, variantId) ? { ...item, quantity } : item,
      );
    });
  }

  async removeItem(
    ownerKey: string,
    productId: string,
    variantId?: string,
  ): Promise<CartItem[]> {
    const owner = requireOwner(ownerKey);
    return this.store.update(owner, (items) => {
      const next = items.filter(
        (item) => !isSameLine(item, productId, variantId),
      );
      if (next.length === items.length) {
        throw new NotFoundException('This product is not in the cart.');
      }
      return next;
    });
  }

  /**
   * SCRUM-17. Moves a guest cart into a customer cart at login. Quantities of the same product and
   * size are added and capped at the stock and per-line maximum. Active products that gained sizes
   * after being added to the guest cart keep their unsized line for size selection (`needsSize`),
   * while checkout stays blocked until a size is chosen. Products that were removed or sold out
   * are dropped. The guest cart is emptied afterwards.
   */
  async mergeGuestCart(guestKey: string, userKey: string): Promise<CartItem[]> {
    const guest = requireOwner(guestKey);
    const user = requireOwner(userKey);
    if (guest === user) return this.store.load(user);

    // Read, add and empty in one step in the store, so nothing is copied twice and nothing is lost.
    // The store reads the stock in the same step; checkout checks it again (SCRUM-24).
    return this.store.merge(guest, user, (guestItems, userItems, stockById) => {
      const merged = new Map(
        userItems.map((item) => [
          cartLineKey(item.productId, item.variantId),
          item,
        ]),
      );
      for (const item of guestItems) {
        const key = cartLineKey(item.productId, item.variantId);
        const stock = stockById.get(key);
        if (stock === undefined) continue;
        const combined = (merged.get(key)?.quantity ?? 0) + item.quantity;
        const quantity = Math.min(combined, stock, MAX_QUANTITY_PER_ITEM);
        if (quantity > 0) merged.set(key, { ...item, quantity });
      }
      return [...merged.values()];
    });
  }

  /** Stock of a product a customer may buy. Out-of-stock products cannot go in the cart. */
  private async stockOf(
    productId: string,
    variantId?: string,
  ): Promise<number> {
    const product = await this.products.findById(productId);
    if (!product) {
      throw new NotFoundException('Product not found.');
    }
    const stock = lineStock(product, variantId);
    if (stock === undefined) {
      throw new BadRequestException(
        variantId
          ? 'This size is not available for this product.'
          : 'Choose a size for this product.',
      );
    }
    if (stock <= 0) {
      throw new BadRequestException(
        variantId
          ? 'This size is out of stock.'
          : 'This product is out of stock.',
      );
    }
    return stock;
  }
}

function isSameLine(
  item: CartItem,
  productId: string,
  variantId?: string,
): boolean {
  return item.productId === productId && item.variantId === variantId;
}

function requireQuantity(quantity: number): void {
  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_QUANTITY_PER_ITEM
  ) {
    throw new BadRequestException(
      `Quantity must be a whole number between 1 and ${MAX_QUANTITY_PER_ITEM}.`,
    );
  }
}

function requireOwner(ownerKey: string): string {
  const trimmed = ownerKey.trim();
  if (!trimmed) {
    throw new BadRequestException('A cart owner is required.');
  }
  return trimmed;
}
