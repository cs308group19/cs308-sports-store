import { randomBytes } from 'node:crypto';
import { TEST_ENV } from '../../test/helpers/test-env.js';
import { validateEnv } from './env.js';

describe('validateEnv', () => {
  it('accepts a complete environment and applies defaults', () => {
    const { PORT: _port, CORS_ORIGIN: _origin, ...rest } = TEST_ENV;
    const env = validateEnv(rest);
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGIN).toBe('http://localhost:5173');
  });

  it.each([
    'SUPABASE_URL',
    'SUPABASE_SECRET_KEY',
    'DATABASE_URL',
    'FIELD_ENCRYPTION_KEY',
    'SUPPORT_LINK_SECRET',
  ])('rejects a missing %s', (name) => {
    expect(() => validateEnv({ ...TEST_ENV, [name]: '' })).toThrow(name);
  });

  it('rejects an encryption key that is not 32 bytes', () => {
    expect(() =>
      validateEnv({
        ...TEST_ENV,
        FIELD_ENCRYPTION_KEY: randomBytes(16).toString('base64'),
      }),
    ).toThrow(/32 random bytes/);
  });

  it('rejects an invalid Supabase URL', () => {
    expect(() =>
      validateEnv({ ...TEST_ENV, SUPABASE_URL: 'not a url' }),
    ).toThrow(/SUPABASE_URL/);
  });

  it('strips trailing slashes from the Supabase URL', () => {
    expect(
      validateEnv({ ...TEST_ENV, SUPABASE_URL: 'https://x.supabase.co//' })
        .SUPABASE_URL,
    ).toBe('https://x.supabase.co');
  });

  it('rejects an invalid port', () => {
    expect(() => validateEnv({ ...TEST_ENV, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('leaves the optional settings off by default', () => {
    const env = validateEnv(TEST_ENV);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.SUPABASE_JWT_SECRET).toBeUndefined();
  });

  it.each([
    ['1', 1],
    ['false', false],
    ['loopback', 'loopback'],
  ])('reads TRUST_PROXY=%s', (value, expected) => {
    expect(validateEnv({ ...TEST_ENV, TRUST_PROXY: value }).TRUST_PROXY).toBe(
      expected,
    );
  });

  it('refuses TRUST_PROXY=true, which would let clients fake their IP', () => {
    expect(() => validateEnv({ ...TEST_ENV, TRUST_PROXY: 'true' })).toThrow(
      /TRUST_PROXY/,
    );
  });

  describe('live support opening hours (SCRUM-47)', () => {
    it('defaults to weekdays in Istanbul', () => {
      const env = validateEnv(TEST_ENV);
      expect(env.SUPPORT_SCHEDULE).toBe('1-5 09:00-18:00');
      expect(env.SUPPORT_TIMEZONE).toBe('Europe/Istanbul');
    });

    it('reads another schedule and time zone', () => {
      const env = validateEnv({
        ...TEST_ENV,
        SUPPORT_SCHEDULE: ' 1-5 09:00-18:00;6 10:00-14:00 ',
        SUPPORT_TIMEZONE: 'Europe/Berlin',
      });
      expect(env.SUPPORT_SCHEDULE).toBe('1-5 09:00-18:00;6 10:00-14:00');
      expect(env.SUPPORT_TIMEZONE).toBe('Europe/Berlin');
    });

    it.each([
      ['SUPPORT_SCHEDULE', 'weekdays'],
      ['SUPPORT_TIMEZONE', 'Istanbul/Europe'],
    ])('refuses a %s it cannot read', (name, value) => {
      expect(() => validateEnv({ ...TEST_ENV, [name]: value })).toThrow(name);
    });
  });

  describe('support emails (SCRUM-116)', () => {
    it('needs a link secret of at least 32 characters', () => {
      expect(() =>
        validateEnv({ ...TEST_ENV, SUPPORT_LINK_SECRET: 'a'.repeat(31) }),
      ).toThrow(/SUPPORT_LINK_SECRET/);
      expect(
        validateEnv({ ...TEST_ENV, SUPPORT_LINK_SECRET: 'a'.repeat(32) })
          .SUPPORT_LINK_SECRET,
      ).toHaveLength(32);
    });

    it('does not repeat the secret when refusing it', () => {
      expect(() =>
        validateEnv({ ...TEST_ENV, SUPPORT_LINK_SECRET: 'short-secret' }),
      ).toThrow(expect.not.objectContaining({ message: /short-secret/ }));
    });

    it.each([
      [undefined, 'http://localhost:5173'],
      ['https://shop.example.com/', 'https://shop.example.com'],
      ['https://example.com/store//', 'https://example.com/store'],
    ])('reads APP_URL %s', (value, expected) => {
      expect(validateEnv({ ...TEST_ENV, APP_URL: value }).APP_URL).toBe(
        expected,
      );
    });

    it.each([
      'shop.example.com',
      'ftp://shop.example.com',
      'javascript:alert(1)',
      'https://user:pass@shop.example.com',
      'https://shop.example.com?x=1',
      'https://shop.example.com#a',
    ])('refuses APP_URL %s', (value) => {
      expect(() => validateEnv({ ...TEST_ENV, APP_URL: value })).toThrow(
        /APP_URL/,
      );
    });
  });

  describe('support uploads folder (SCRUM-48)', () => {
    it.each([
      [undefined, 'var/support-uploads'],
      ['  ', 'var/support-uploads'],
      ['/srv/rally/uploads', '/srv/rally/uploads'],
    ])('reads SUPPORT_UPLOAD_DIR %j', (value, expected) => {
      expect(
        validateEnv({ ...TEST_ENV, SUPPORT_UPLOAD_DIR: value })
          .SUPPORT_UPLOAD_DIR,
      ).toBe(expected);
    });
  });

  describe('media storage settings', () => {
    it('defaults to local disk and standard Supabase bucket names', () => {
      const env = validateEnv(TEST_ENV);
      expect(env.STORAGE_DRIVER).toBe('local');
      expect(env.CATALOGUE_UPLOAD_DIR).toBe('var/catalogue-uploads');
      expect(env.SUPABASE_CATALOGUE_BUCKET).toBe('catalogue-media');
      expect(env.SUPABASE_SUPPORT_BUCKET).toBe('support-attachments');
    });

    it('accepts supabase driver and custom bucket names', () => {
      const env = validateEnv({
        ...TEST_ENV,
        STORAGE_DRIVER: 'supabase',
        CATALOGUE_UPLOAD_DIR: '/srv/rally/catalogue',
        SUPABASE_CATALOGUE_BUCKET: 'store-catalogue',
        SUPABASE_SUPPORT_BUCKET: 'store-support',
      });
      expect(env.STORAGE_DRIVER).toBe('supabase');
      expect(env.CATALOGUE_UPLOAD_DIR).toBe('/srv/rally/catalogue');
      expect(env.SUPABASE_CATALOGUE_BUCKET).toBe('store-catalogue');
      expect(env.SUPABASE_SUPPORT_BUCKET).toBe('store-support');
    });

    it('rejects a catalogue bucket matching the default private bucket', () => {
      expect(() =>
        validateEnv({
          ...TEST_ENV,
          SUPABASE_CATALOGUE_BUCKET: ' support-attachments ',
        }),
      ).toThrow(/must be different/);
    });

    it('rejects unknown storage drivers and malformed bucket names', () => {
      expect(() => validateEnv({ ...TEST_ENV, STORAGE_DRIVER: 's3' })).toThrow(
        /STORAGE_DRIVER/,
      );
      expect(() =>
        validateEnv({ ...TEST_ENV, SUPABASE_CATALOGUE_BUCKET: 'Bad_Bucket' }),
      ).toThrow(/SUPABASE_CATALOGUE_BUCKET/);
      expect(() =>
        validateEnv({ ...TEST_ENV, SUPABASE_SUPPORT_BUCKET: '-leading' }),
      ).toThrow(/SUPABASE_SUPPORT_BUCKET/);
    });
  });

  describe('invoice email settings (SCRUM-26)', () => {
    it('defaults to a local Mailpit with no login', () => {
      const env = validateEnv(TEST_ENV);
      expect(env.SMTP_HOST).toBe('localhost');
      expect(env.SMTP_PORT).toBe(1025);
      expect(env.SMTP_USER).toBeUndefined();
      expect(env.SMTP_PASS).toBeUndefined();
      expect(env.MAIL_FROM).toBe('RALLY Sports <no-reply@rally.store>');
    });

    it('reads the SMTP settings', () => {
      const env = validateEnv({
        ...TEST_ENV,
        SMTP_HOST: 'smtp.ethereal.email',
        SMTP_PORT: '587',
        SMTP_USER: 'user',
        SMTP_PASS: 'secret',
        MAIL_FROM: 'Shop <shop@example.com>',
      });
      expect(env).toMatchObject({
        SMTP_HOST: 'smtp.ethereal.email',
        SMTP_PORT: 587,
        SMTP_USER: 'user',
        SMTP_PASS: 'secret',
        MAIL_FROM: 'Shop <shop@example.com>',
      });
    });

    it('treats empty values, as in a copied .env.example, as not set', () => {
      const env = validateEnv({
        ...TEST_ENV,
        SMTP_HOST: '',
        SMTP_PORT: '',
        SMTP_USER: '',
        SMTP_PASS: '',
        MAIL_FROM: '',
      });
      expect(env.SMTP_HOST).toBe('localhost');
      expect(env.SMTP_PORT).toBe(1025);
      expect(env.SMTP_USER).toBeUndefined();
    });

    it('rejects an invalid SMTP port', () => {
      expect(() => validateEnv({ ...TEST_ENV, SMTP_PORT: 'abc' })).toThrow(
        /SMTP_PORT/,
      );
    });

    it('rejects a user without a password and a password without a user', () => {
      expect(() => validateEnv({ ...TEST_ENV, SMTP_USER: 'user' })).toThrow(
        /SMTP_USER and SMTP_PASS/,
      );
      expect(() => validateEnv({ ...TEST_ENV, SMTP_PASS: 'secret' })).toThrow(
        /SMTP_USER and SMTP_PASS/,
      );
    });
  });
});
