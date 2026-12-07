import { BadRequestException } from '@nestjs/common';

export class TaxIdRequiredException extends BadRequestException {
  constructor() {
    super('Enter your tax ID to place an order.');
  }
}
