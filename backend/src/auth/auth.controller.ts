import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from './auth.types.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public, Roles } from './decorators.js';
import { ProfileDetailsDto } from './dto/profile-details.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { UserRole } from './roles.js';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @HttpCode(201)
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Get('me')
  @Header('Cache-Control', 'private, no-store')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.toMe(user);
  }

  @Roles(UserRole.customer)
  @Patch('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: ProfileDetailsDto) {
    return this.auth.updateMe(user, dto);
  }
}
