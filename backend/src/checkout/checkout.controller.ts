import { Body, Controller, Inject, Post } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { CheckoutDto } from './checkout.dto.js';
import { CheckoutService, type CheckoutResponse } from './checkout.service.js';
import { mockPaymentCardDetails } from './mock-bank.js';

@Roles(UserRole.customer)
@Controller('me/checkout')
export class CheckoutController {
  constructor(
    @Inject(CheckoutService) private readonly checkout: CheckoutService,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
  ) {}

  @Post()
  async placeOrder(
    @CurrentUser() user: AuthUser,
    @Body() body: CheckoutDto,
  ): Promise<CheckoutResponse> {
    const order = await this.checkout.placeOrder(
      user.id,
      {
        deliveryRecipient: body.deliveryRecipient,
        deliveryAddress: body.deliveryAddress,
      },
      mockPaymentCardDetails(body.cardNumber),
      body.reviewedCart,
      body.taxId,
      body.homeAddress,
    );
    void this.invoices.sendInvoiceEmail(order.invoiceId);
    return order;
  }
}
