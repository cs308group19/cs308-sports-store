import {
  Body,
  Controller,
  Delete,
  Inject,
  Param,
  Patch,
  Post,
  UploadedFile,
} from '@nestjs/common';
import { Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import type { UploadedPart } from '../storage/file-validation.js';
import {
  UpdateProductImageDto,
  UploadProductImageDto,
} from './catalogue-media.dto.js';
import { CatalogueMediaService } from './catalogue-media.service.js';
import { AcceptsCatalogueImage } from './catalogue-media.upload.js';

/**
 * Product-manager-only catalogue photo management. All uploads pass through NestJS so auth,
 * role checks, magic-byte validation, 5 MB limits and WebP processing are always enforced.
 */
@Roles(UserRole.product_manager)
@Controller('staff')
export class CatalogueMediaController {
  constructor(
    @Inject(CatalogueMediaService)
    private readonly media: CatalogueMediaService,
  ) {}

  @Post('products/:id/images')
  @AcceptsCatalogueImage()
  uploadProductImage(
    @Param('id') id: string,
    @UploadedFile() file: UploadedPart | undefined,
    @Body() body: UploadProductImageDto,
  ) {
    return this.media.uploadProductImage(parseId(id, 'product id'), file, body);
  }

  @Patch('products/:id/images/:imageId')
  updateProductImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @Body() body: UpdateProductImageDto,
  ) {
    return this.media.updateProductImage(
      parseId(id, 'product id'),
      parseId(imageId, 'image id'),
      body,
    );
  }

  @Delete('products/:id/images/:imageId')
  deleteProductImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
  ) {
    return this.media.deleteProductImage(
      parseId(id, 'product id'),
      parseId(imageId, 'image id'),
    );
  }

  @Post('categories/:id/image')
  @AcceptsCatalogueImage()
  uploadCategoryImage(
    @Param('id') id: string,
    @UploadedFile() file: UploadedPart | undefined,
  ) {
    return this.media.uploadCategoryImage(parseId(id, 'category id'), file);
  }

  @Delete('categories/:id/image')
  deleteCategoryImage(@Param('id') id: string) {
    return this.media.deleteCategoryImage(parseId(id, 'category id'));
  }
}
