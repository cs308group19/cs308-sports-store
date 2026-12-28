import { Module } from '@nestjs/common';
import { CatalogueMediaController } from './catalogue-media.controller.js';
import { CatalogueMediaService } from './catalogue-media.service.js';
import { ProductDetailController } from './product-detail.controller.js';
import { ProductDetailService } from './product-detail.service.js';
import { ProductListController } from './product-list.controller.js';
import { ProductStockController } from './product-stock.controller.js';
import { ProductListService } from './product-list.service.js';

/** Customer-facing catalogue (SCRUM-13/14) and product-manager catalogue media endpoints. */
@Module({
  controllers: [
    ProductListController,
    ProductDetailController,
    CatalogueMediaController,
    ProductStockController,
  ],
  providers: [ProductListService, ProductDetailService, CatalogueMediaService],
  exports: [ProductListService, ProductDetailService, CatalogueMediaService],
})
export class ProductDetailModule {}
