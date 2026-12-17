import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import { InvoicesService } from './invoices.service.js';

@Controller('staff/invoices')
@Roles(UserRole.sales_manager, UserRole.product_manager)
export class StaffInvoicesController {
  constructor(
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Query('startDate') startDate: unknown,
    @Query('endDate') endDate: unknown,
  ) {
    return this.invoices.listForManagers(startDate, endDate);
  }

  @Get(':id/pdf')
  @Header('Cache-Control', 'private, no-store')
  async pdf(@Param('id') id: string): Promise<StreamableFile> {
    const { filename, content } = await this.invoices.getPdfForManagers(
      parseId(id, 'invoice id'),
    );
    return new StreamableFile(content, {
      type: 'application/pdf',
      disposition: `attachment; filename="${filename}"`,
      length: content.length,
    });
  }
}
