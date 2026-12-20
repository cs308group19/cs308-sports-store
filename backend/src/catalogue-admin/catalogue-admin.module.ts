import { Module } from '@nestjs/common';
import {
  StaffCategoriesController,
  StaffProductsController,
} from './catalogue-admin.controller.js';
import { CatalogueAdminService } from './catalogue-admin.service.js';

/** SCRUM-36 and SCRUM-37. The product manager's products, categories and stock. */
@Module({
  controllers: [StaffProductsController, StaffCategoriesController],
  providers: [CatalogueAdminService],
})
export class CatalogueAdminModule {}
