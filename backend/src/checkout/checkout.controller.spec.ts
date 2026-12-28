import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/auth.types.js';
import type { InvoicesService } from '../invoices/invoices.service.js';
import { CheckoutController } from './checkout.controller.js';
import type { CheckoutDto } from './checkout.dto.js';
import type { CheckoutService } from './checkout.service.js';

const checkout = { placeOrder: vi.fn() };
const invoices = { sendInvoiceEmail: vi.fn() };
const controller = new CheckoutController(
  checkout as unknown as CheckoutService,
  invoices as unknown as InvoicesService,
);

const user = { id: '11111111-1111-4111-8111-111111111111' } as AuthUser;
const ORDER = { orderId: '7', orderNumber: 'RLY-ABC', invoiceId: '9' };

/** The body after CheckoutDto has removed the spaces from the card number. */
const body = (cardNumber = '4242424242424242'): CheckoutDto => ({
  deliveryRecipient: 'Deniz Yılmaz',
  deliveryAddress: '123 Fast Lane, Istanbul',
  cardholderName: 'Deniz Yılmaz',
  cardNumber,
  expiry: '12/30',
  cvv: '9731',
  reviewedCart: {
    items: [{ productId: '2', quantity: 1, lineTotalCents: 1_200 }],
    totalCents: 2_096,
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  checkout.placeOrder.mockResolvedValue(ORDER);
  invoices.sendInvoiceEmail.mockResolvedValue(undefined);
});

describe('CheckoutController.placeOrder, approved payment', () => {
  it.each([
    ['Visa', '4242424242424242', '4242'],
    ['Mastercard', '2223000048400011', '0011'],
    ['Amex', '378282246310005', '0005'],
    ['Card', '6011111111111117', '1117'],
  ])(
    'passes on only the %s label and the last four card digits',
    async (cardBrand, cardNumber, cardLast4) => {
      const input = body(cardNumber);
      await controller.placeOrder(user, input);

      expect(checkout.placeOrder).toHaveBeenCalledWith(
        user.id,
        {
          deliveryRecipient: 'Deniz Yılmaz',
          deliveryAddress: '123 Fast Lane, Istanbul',
        },
        { cardBrand, cardLast4 },
        input.reviewedCart,
        undefined,
        undefined,
      );
      const passedOn = JSON.stringify(checkout.placeOrder.mock.calls);
      expect(passedOn).not.toContain(cardNumber);
      expect(passedOn).not.toContain(input.cvv);
      expect(passedOn).not.toContain(input.expiry);
    },
  );

  it('returns the order ids and sends the invoice email for that invoice', async () => {
    await expect(controller.placeOrder(user, body())).resolves.toEqual(ORDER);

    expect(invoices.sendInvoiceEmail).toHaveBeenCalledWith('9');
  });

  it('answers without waiting for the invoice email', async () => {
    invoices.sendInvoiceEmail.mockReturnValue(new Promise(() => {}));

    await expect(controller.placeOrder(user, body())).resolves.toEqual(ORDER);
  });

  it('does not send an invoice email when the order is refused', async () => {
    checkout.placeOrder.mockRejectedValue(new Error('stock'));

    await expect(controller.placeOrder(user, body())).rejects.toThrow('stock');

    expect(invoices.sendInvoiceEmail).not.toHaveBeenCalled();
  });
});
