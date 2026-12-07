import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import type { Env } from '../config/env.js';
import type { Profile } from '../generated/prisma/client.js';
import type { UserRole } from '../auth/roles.js';
import { MAIL_TRANSPORT, type MailTransport } from '../mail/mail.transport.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SupabaseAdminService } from '../supabase/supabase-admin.service.js';

export interface CreateAccountInput {
  email: string;
  password: string;
  fullName: string;
  role: UserRole;
  taxId?: string;
  homeAddress?: string;
}

const EMAIL_TAKEN_CODES = new Set(['email_exists', 'user_already_exists']);

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupabaseAdminService)
    private readonly supabase: SupabaseAdminService,
    @Inject(FieldEncryptionService)
    private readonly encryption: FieldEncryptionService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
  ) {}

  createAccount(input: CreateAccountInput): Promise<Profile> {
    return this.provisionAccount(input, false);
  }

  updateProfileDetails(
    userId: string,
    { taxId, homeAddress }: Pick<CreateAccountInput, 'taxId' | 'homeAddress'>,
  ): Promise<Profile> {
    return this.prisma.profile.update({
      where: { id: userId },
      data: {
        taxIdEncrypted:
          taxId === undefined ? undefined : this.encryption.encrypt(taxId),
        homeAddress,
      },
    });
  }

  private async provisionAccount(
    input: CreateAccountInput,
    emailConfirmed: boolean,
  ): Promise<Profile> {
    const email = input.email.trim().toLowerCase();

    const { data, error } = await this.supabase.auth.createUser({
      email,
      password: input.password,
      email_confirm: emailConfirmed,
    });
    if (error || !data.user) {
      if (error?.code && EMAIL_TAKEN_CODES.has(error.code)) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }
      if (error?.code === 'weak_password') {
        throw new BadRequestException(
          'Password does not meet the password policy',
        );
      }
      this.logger.error(
        `Supabase createUser failed: ${error?.code ?? 'unknown'} ${error?.message ?? ''}`,
      );
      throw new InternalServerErrorException('Could not create the account');
    }

    const userId = data.user.id;
    try {
      if (!emailConfirmed && data.user.email_confirmed_at) {
        this.logger.error(`Supabase unexpectedly confirmed new user ${userId}`);
        throw new InternalServerErrorException('Could not create the account');
      }

      const profile = await this.prisma.profile.create({
        data: {
          id: userId,
          email,
          fullName: input.fullName,
          taxIdEncrypted: input.taxId
            ? this.encryption.encrypt(input.taxId)
            : null,
          homeAddress: input.homeAddress ?? null,
          role: input.role,
        },
      });
      if (!emailConfirmed) await this.sendConfirmation(profile, input.password);
      return profile;
    } catch (error) {
      // The profile references the Auth user with ON DELETE CASCADE.
      const { error: deleteError } =
        await this.supabase.auth.deleteUser(userId);
      if (deleteError) {
        this.logger.error(
          `Could not roll back auth user ${userId}: ${deleteError.message}`,
        );
      }
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }
      throw error;
    }
  }

  private async sendConfirmation(profile: Profile, password: string) {
    try {
      // createUser reserves the email first. generateLink can reuse an existing unconfirmed user.
      const { data, error } = await this.supabase.auth.generateLink({
        type: 'signup',
        email: profile.email,
        password,
      });
      const tokenHash = data.properties?.hashed_token;
      if (
        error ||
        data.user?.id !== profile.id ||
        data.user.email_confirmed_at ||
        !tokenHash
      ) {
        throw new Error(
          'Supabase did not issue a signup token for the new user',
        );
      }

      const url = new URL(
        `${this.config.get('APP_URL', { infer: true })}/auth/confirm`,
      );
      url.hash = new URLSearchParams({ 'confirm-email': tokenHash }).toString();
      await this.mail.sendMail({
        from: this.config.get('MAIL_FROM', { infer: true }),
        to: { address: profile.email, name: '' },
        subject: 'Confirm your RALLY email address',
        text: [
          'Open this link to confirm your email address and finish creating your RALLY account:',
          url.href,
          '',
          'If you did not sign up for RALLY, you can ignore this email.',
        ].join('\n'),
      });
    } catch {
      this.logger.warn(
        `Could not send the confirmation email for user ${profile.id}`,
      );
      throw new ServiceUnavailableException(
        'Could not send the confirmation email. Please try signing up again.',
      );
    }
  }

  /** Used by the demo seed: creates the account, or resets password, details and role if it exists. */
  async upsertAccount(
    input: CreateAccountInput,
  ): Promise<{ profile: Profile; created: boolean }> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.prisma.profile.findUnique({ where: { email } });
    if (!existing) {
      return {
        profile: await this.provisionAccount(input, true),
        created: true,
      };
    }

    const { error } = await this.supabase.auth.updateUserById(existing.id, {
      password: input.password,
      email_confirm: true,
    });
    if (error) {
      throw new InternalServerErrorException(
        `Could not update the auth user for ${email}: ${error.message}`,
      );
    }
    const profile = await this.prisma.profile.update({
      where: { id: existing.id },
      data: {
        fullName: input.fullName,
        taxIdEncrypted: input.taxId
          ? this.encryption.encrypt(input.taxId)
          : null,
        homeAddress: input.homeAddress ?? null,
        role: input.role,
      },
    });
    return { profile, created: false };
  }

  /** The only way to give someone a non-customer role. Called from the user:set-role script. */
  async setRole(
    email: string,
    role: UserRole,
  ): Promise<{ profile: Profile; previousRole: UserRole }> {
    const normalized = email.trim().toLowerCase();
    const existing = await this.prisma.profile.findUnique({
      where: { email: normalized },
    });
    if (!existing) {
      throw new NotFoundException(`No user with email ${normalized}`);
    }
    const profile = await this.prisma.profile.update({
      where: { id: existing.id },
      data: { role },
    });
    return { profile, previousRole: existing.role };
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === 'P2002'
    );
  }
}
