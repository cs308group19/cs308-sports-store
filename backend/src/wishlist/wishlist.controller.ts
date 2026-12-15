import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsString } from 'class-validator';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import { WishlistService } from './wishlist.service.js';

class MergeWishlistDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  productIds!: string[];
}

@Roles(UserRole.customer)
@Controller('me/wishlist')
export class WishlistController {
  constructor(
    @Inject(WishlistService) private readonly wishlist: WishlistService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: AuthUser) {
    return this.wishlist.list(user.id);
  }

  @Put('items/:productId')
  @Header('Cache-Control', 'private, no-store')
  save(@CurrentUser() user: AuthUser, @Param('productId') productId: string) {
    return this.wishlist.save(user.id, parseId(productId, 'product id'));
  }

  @Delete('items/:productId')
  @Header('Cache-Control', 'private, no-store')
  remove(@CurrentUser() user: AuthUser, @Param('productId') productId: string) {
    return this.wishlist.remove(user.id, parseId(productId, 'product id'));
  }

  @Post('merge')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  merge(@CurrentUser() user: AuthUser, @Body() body: MergeWishlistDto) {
    return this.wishlist.merge(
      user.id,
      body.productIds.map((id) => parseId(id, 'product id')),
    );
  }
}
