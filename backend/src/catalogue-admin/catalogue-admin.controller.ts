import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import {
  ChangeStockDto,
  CreateCategoryDto,
  CreateProductDto,
} from './catalogue-admin.dto.js';
import { CatalogueAdminService } from './catalogue-admin.service.js';

/** SCRUM-36 and SCRUM-37. Only product managers open these routes; every other role gets 403. */
@Roles(UserRole.product_manager)
@Controller('staff/products')
export class StaffProductsController {
  constructor(
    @Inject(CatalogueAdminService)
    private readonly catalogue: CatalogueAdminService,
  ) {}

  /** GET /api/staff/products */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list() {
    return this.catalogue.listProducts();
  }

  /** POST /api/staff/products */
  @Post()
  create(@Body() body: CreateProductDto) {
    return this.catalogue.createProduct(body);
  }

  /** PATCH /api/staff/products/12/stock with { "change": -3 } */
  @Patch(':id/stock')
  changeStock(@Param('id') id: string, @Body() body: ChangeStockDto) {
    return this.catalogue.changeStock(parseId(id, 'product id'), body.change);
  }

  /** DELETE /api/staff/products/12 archives the product. */
  @Delete(':id')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.catalogue.archiveProduct(parseId(id, 'product id'));
  }
}

/** SCRUM-36. Only product managers open these routes; every other role gets 403. */
@Roles(UserRole.product_manager)
@Controller('staff/categories')
export class StaffCategoriesController {
  constructor(
    @Inject(CatalogueAdminService)
    private readonly catalogue: CatalogueAdminService,
  ) {}

  /** GET /api/staff/categories */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list() {
    return this.catalogue.listCategories();
  }

  /** POST /api/staff/categories */
  @Post()
  create(@Body() body: CreateCategoryDto) {
    return this.catalogue.createCategory(body);
  }

  /** DELETE /api/staff/categories/3 archives the category. */
  @Delete(':id')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.catalogue.archiveCategory(parseId(id, 'category id'));
  }
}
