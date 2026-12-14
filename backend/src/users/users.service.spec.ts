import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { makeProfile } from '../../test/helpers/profile.js';
import { fakeConfig } from '../../test/helpers/test-env.js';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service.js';
import { UserRole } from '../auth/roles.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  const createUser = vi.fn();
  const generateLink = vi.fn();
  const deleteUser = vi.fn();
  const updateUserById = vi.fn();
  const sendMail = vi.fn();
  const profile = { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() };
  const encryption = new FieldEncryptionService(fakeConfig());
  let service: UsersService;

  const input = {
    email: 'Alex@Example.com',
    password: 'Rally1234',
    fullName: 'Alex Morgan',
    taxId: 'TR-308-58-991',
    homeAddress: '12 Main Street, Istanbul',
    role: UserRole.customer,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    deleteUser.mockResolvedValue({ error: null });
    generateLink.mockResolvedValue({
      data: {
        user: { id: 'u1' },
        properties: { hashed_token: 'signup-token' },
      },
      error: null,
    });
    service = new UsersService(
      { profile } as never,
      {
        auth: { createUser, generateLink, deleteUser, updateUserById },
      } as never,
      encryption,
      fakeConfig({
        APP_URL: 'https://shop.rally.test',
        MAIL_FROM: 'RALLY Sports <no-reply@example.com>',
      }),
      { sendMail },
    );
  });

  describe('createAccount', () => {
    it('creates an unconfirmed user and mails the signup link after saving its profile', async () => {
      createUser.mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      });
      profile.create.mockImplementation(async ({ data }) => makeProfile(data));

      const created = await service.createAccount(input);

      expect(createUser).toHaveBeenCalledWith({
        email: 'alex@example.com',
        password: 'Rally1234',
        email_confirm: false,
      });
      const data = profile.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        id: 'u1',
        email: 'alex@example.com',
        role: 'customer',
      });
      expect(data.taxIdEncrypted).toMatch(/^v1:/);
      expect(data.taxIdEncrypted).not.toContain('TR-308-58-991');
      expect(created.id).toBe('u1');
      expect(generateLink).toHaveBeenCalledWith({
        type: 'signup',
        email: 'alex@example.com',
        password: 'Rally1234',
      });
      expect(profile.create).toHaveBeenCalledBefore(generateLink);
      expect(sendMail).toHaveBeenCalledWith({
        from: 'RALLY Sports <no-reply@example.com>',
        to: { address: 'alex@example.com', name: '' },
        subject: 'Confirm your RALLY email address',
        text: expect.stringContaining(
          'https://shop.rally.test/auth/confirm#confirm-email=signup-token',
        ),
      });
      expect(sendMail.mock.calls[0][0].text).not.toMatch(/Rally1234|TR-308/);
    });

    it('answers 409 when the email is already registered', async () => {
      createUser.mockResolvedValue({
        data: { user: null },
        error: { code: 'email_exists', message: 'x' },
      });
      await expect(service.createAccount(input)).rejects.toThrow(
        ConflictException,
      );
      expect(profile.create).not.toHaveBeenCalled();
      expect(generateLink).not.toHaveBeenCalled();
      expect(deleteUser).not.toHaveBeenCalled();
    });

    it('answers 400 when Supabase rejects the password', async () => {
      createUser.mockResolvedValue({
        data: { user: null },
        error: { code: 'weak_password', message: 'x' },
      });
      await expect(service.createAccount(input)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('deletes the auth user again when the profile cannot be written', async () => {
      createUser.mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      });
      profile.create.mockRejectedValue(new Error('db down'));

      await expect(service.createAccount(input)).rejects.toThrow('db down');
      expect(deleteUser).toHaveBeenCalledWith('u1');
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('answers 409 and rolls back when two registrations race for the same email', async () => {
      createUser.mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      });
      profile.create.mockRejectedValue(
        Object.assign(new Error('unique'), { code: 'P2002' }),
      );

      await expect(service.createAccount(input)).rejects.toThrow(
        ConflictException,
      );
      expect(deleteUser).toHaveBeenCalledWith('u1');
    });

    it('rejects an unexpectedly confirmed customer from Auth', async () => {
      createUser.mockResolvedValue({
        data: {
          user: { id: 'u1', email_confirmed_at: '2026-12-01T00:00:00Z' },
        },
        error: null,
      });

      await expect(service.createAccount(input)).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(profile.create).not.toHaveBeenCalled();
      expect(deleteUser).toHaveBeenCalledWith('u1');
    });

    it('rolls back the new account if the signup link belongs to a different user', async () => {
      createUser.mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      });
      profile.create.mockImplementation(async ({ data }) => makeProfile(data));
      generateLink.mockResolvedValue({
        data: {
          user: { id: 'other-user' },
          properties: { hashed_token: 'other-token' },
        },
        error: null,
      });

      await expect(service.createAccount(input)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(sendMail).not.toHaveBeenCalled();
      expect(deleteUser).toHaveBeenCalledExactlyOnceWith('u1');
    });

    it('rolls back the account when SMTP fails so the customer can retry', async () => {
      createUser.mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      });
      profile.create.mockImplementation(async ({ data }) => makeProfile(data));
      sendMail.mockRejectedValue(new Error('SMTP unavailable'));

      await expect(service.createAccount(input)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(deleteUser).toHaveBeenCalledWith('u1');
    });
  });

  describe('upsertAccount', () => {
    it('creates a confirmed demo account without requiring contact details or SMTP', async () => {
      profile.findUnique.mockResolvedValue(null);
      createUser.mockResolvedValue({
        data: { user: { id: 'u1' } },
        error: null,
      });
      profile.create.mockImplementation(async ({ data }) => makeProfile(data));

      const result = await service.upsertAccount({
        email: 'p@rally.store',
        password: 'Staff1234',
        fullName: 'P',
        role: UserRole.product_manager,
      });
      expect(result.created).toBe(true);
      expect(createUser).toHaveBeenCalledWith({
        email: 'p@rally.store',
        password: 'Staff1234',
        email_confirm: true,
      });
      expect(profile.create.mock.calls[0][0].data).toMatchObject({
        taxIdEncrypted: null,
        homeAddress: null,
        role: 'product_manager',
      });
      expect(generateLink).not.toHaveBeenCalled();
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('resets password, details and role when the account exists', async () => {
      profile.findUnique.mockResolvedValue(makeProfile({ id: 'u1' }));
      updateUserById.mockResolvedValue({ error: null });
      profile.update.mockImplementation(async ({ data }) => makeProfile(data));

      const result = await service.upsertAccount({
        ...input,
        role: UserRole.sales_manager,
      });

      expect(result.created).toBe(false);
      expect(updateUserById).toHaveBeenCalledWith('u1', {
        password: 'Rally1234',
        email_confirm: true,
      });
      expect(profile.update.mock.calls[0][0].data.role).toBe('sales_manager');
      expect(createUser).not.toHaveBeenCalled();
    });
  });

  describe('setRole', () => {
    it('updates the role and reports the previous one', async () => {
      profile.findUnique.mockResolvedValue(
        makeProfile({ id: 'u1', role: 'customer' }),
      );
      profile.update.mockImplementation(async ({ data }) =>
        makeProfile({ id: 'u1', ...data }),
      );

      const result = await service.setRole(
        ' Jamie@Rally.store ',
        UserRole.support_agent,
      );

      expect(profile.findUnique).toHaveBeenCalledWith({
        where: { email: 'jamie@rally.store' },
      });
      expect(result.previousRole).toBe('customer');
      expect(result.profile.role).toBe('support_agent');
    });

    it('fails for an unknown email', async () => {
      profile.findUnique.mockResolvedValue(null);
      await expect(
        service.setRole('nobody@rally.store', UserRole.customer),
      ).rejects.toThrow(NotFoundException);
      expect(profile.update).not.toHaveBeenCalled();
    });
  });
});
