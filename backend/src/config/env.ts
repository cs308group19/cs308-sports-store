import {
  DEFAULT_SCHEDULE,
  DEFAULT_TIMEZONE,
  isValidTimeZone,
  parseSchedule,
} from '../support/support.hours.js';

export type StorageDriver = 'local' | 'supabase';

export interface Env {
  PORT: number;
  CORS_ORIGIN: string;
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
  DATABASE_URL: string;
  FIELD_ENCRYPTION_KEY: string;
  /** Only for Supabase projects that still sign tokens with the legacy shared JWT secret. */
  SUPABASE_JWT_SECRET?: string;
  /** Express "trust proxy" setting, so rate limits see the client IP behind a proxy. */
  TRUST_PROXY: boolean | number | string;
  /** Mail server for the invoice email. Defaults to a local Mailpit (localhost:1025). */
  SMTP_HOST: string;
  SMTP_PORT: number;
  /** Leave both empty for a server without a login, such as Mailpit. */
  SMTP_USER?: string;
  SMTP_PASS?: string;
  /** The "From" of every email the store sends. */
  MAIL_FROM: string;
  /** Rally, the shopping assistant. Without both of these its chat answers 503. Server only. */
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  /** How a customer reaches a person: shown by Rally and the chat widget. */
  SUPPORT_PHONE: string;
  SUPPORT_EMAIL: string;
  SUPPORT_HOURS: string;
  /** The opening hours as data, for "open now?", for example `1-5 09:00-18:00;6 10:00-14:00`. */
  SUPPORT_SCHEDULE: string;
  /** The IANA time zone SUPPORT_SCHEDULE is written in. */
  SUPPORT_TIMEZONE: string;
  /** Signs the private links in support emails. Long lived: changing it breaks sent links. */
  SUPPORT_LINK_SECRET: string;
  /** Where customers open the store, for links in emails. No trailing slash. */
  APP_URL: string;
  /** The folder for files attached to support messages. Never one a web server publishes. */
  SUPPORT_UPLOAD_DIR: string;
  /** Where uploaded media lives: local disk (dev/tests) or Supabase Storage buckets. */
  STORAGE_DRIVER: StorageDriver;
  /** Local folder for processed catalogue images when STORAGE_DRIVER=local. */
  CATALOGUE_UPLOAD_DIR: string;
  /** Public Supabase Storage bucket for processed product and category photos. */
  SUPABASE_CATALOGUE_BUCKET: string;
  /** Private Supabase Storage bucket for live support message attachments. */
  SUPABASE_SUPPORT_BUCKET: string;
}

function optional(raw: Record<string, unknown>, name: keyof Env) {
  const value = raw[name];
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : undefined;
}

/**
 * Off by default: trusting X-Forwarded-For without a proxy in front would let clients pick their
 * own IP and dodge the rate limits. Behind a proxy set the number of proxy hops (usually 1), or any
 * value Express accepts (e.g. "loopback" or a list of subnets).
 */
function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') {
    throw new Error(
      'TRUST_PROXY=true trusts any X-Forwarded-For header, so clients could fake their IP. Set the number of proxy hops instead (usually 1).',
    );
  }
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

/** The address of the store's pages. Links in emails are this plus a path. */
function parseAppUrl(value: string | undefined): string {
  const text = value ?? 'http://localhost:5173';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalidAppUrl();
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw invalidAppUrl();
  }
  return text.replace(/\/+$/, '');
}

function invalidAppUrl() {
  return new Error(
    'APP_URL must be the http(s) address of the store, for example https://shop.example.com',
  );
}

const BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

function parseStorageDriver(value: string | undefined): StorageDriver {
  if (value === undefined) return 'local';
  if (value === 'local' || value === 'supabase') return value;
  throw new Error('STORAGE_DRIVER must be either "local" or "supabase".');
}

function parseBucketName(
  value: string | undefined,
  fallback: string,
  name: keyof Env,
): string {
  const bucket = value ?? fallback;
  if (!BUCKET_PATTERN.test(bucket)) {
    throw new Error(
      `${name} must be 2 to 63 lowercase letters, digits or hyphens (starting with a letter or digit).`,
    );
  }
  return bucket;
}

function required(raw: Record<string, unknown>, name: keyof Env): string {
  const value = raw[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(
      `Missing required environment variable ${name} (see .env.example)`,
    );
  }
  return value.trim();
}

/** Validates process.env once at startup so a bad setup fails fast with a clear message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const supabaseUrl = required(raw, 'SUPABASE_URL').replace(/\/+$/, '');
  try {
    new URL(supabaseUrl);
  } catch {
    throw new Error(
      'SUPABASE_URL must be a valid URL, e.g. https://<project-ref>.supabase.co',
    );
  }

  const encryptionKey = required(raw, 'FIELD_ENCRYPTION_KEY');
  if (Buffer.from(encryptionKey, 'base64').length !== 32) {
    throw new Error(
      'FIELD_ENCRYPTION_KEY must be 32 random bytes, base64 encoded (generate one with: openssl rand -base64 32)',
    );
  }

  const port =
    raw.PORT === undefined || raw.PORT === '' ? 3000 : Number(raw.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const smtpPortText = optional(raw, 'SMTP_PORT');
  const smtpPort = smtpPortText === undefined ? 1025 : Number(smtpPortText);
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error('SMTP_PORT must be an integer between 1 and 65535');
  }
  const smtpUser = optional(raw, 'SMTP_USER');
  const smtpPass = optional(raw, 'SMTP_PASS');
  if ((smtpUser === undefined) !== (smtpPass === undefined)) {
    throw new Error('Set both SMTP_USER and SMTP_PASS, or neither of them.');
  }

  const supportLinkSecret = required(raw, 'SUPPORT_LINK_SECRET');
  if (supportLinkSecret.length < 32) {
    throw new Error(
      'SUPPORT_LINK_SECRET must be at least 32 characters (generate one with: openssl rand -base64 32)',
    );
  }
  const appUrl = parseAppUrl(optional(raw, 'APP_URL'));

  const supportSchedule = optional(raw, 'SUPPORT_SCHEDULE') ?? DEFAULT_SCHEDULE;
  parseSchedule(supportSchedule);
  const supportTimeZone = optional(raw, 'SUPPORT_TIMEZONE') ?? DEFAULT_TIMEZONE;
  if (!isValidTimeZone(supportTimeZone)) {
    throw new Error(
      'SUPPORT_TIMEZONE must be an IANA time zone, for example Europe/Istanbul',
    );
  }

  const catalogueBucket = parseBucketName(
    optional(raw, 'SUPABASE_CATALOGUE_BUCKET'),
    'catalogue-media',
    'SUPABASE_CATALOGUE_BUCKET',
  );
  const supportBucket = parseBucketName(
    optional(raw, 'SUPABASE_SUPPORT_BUCKET'),
    'support-attachments',
    'SUPABASE_SUPPORT_BUCKET',
  );
  if (catalogueBucket === supportBucket) {
    throw new Error(
      'SUPABASE_CATALOGUE_BUCKET and SUPABASE_SUPPORT_BUCKET must be different.',
    );
  }

  return {
    PORT: port,
    CORS_ORIGIN:
      typeof raw.CORS_ORIGIN === 'string' && raw.CORS_ORIGIN.trim() !== ''
        ? raw.CORS_ORIGIN.trim()
        : 'http://localhost:5173',
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SECRET_KEY: required(raw, 'SUPABASE_SECRET_KEY'),
    DATABASE_URL: required(raw, 'DATABASE_URL'),
    FIELD_ENCRYPTION_KEY: encryptionKey,
    SUPABASE_JWT_SECRET: optional(raw, 'SUPABASE_JWT_SECRET'),
    TRUST_PROXY: parseTrustProxy(optional(raw, 'TRUST_PROXY')),
    SMTP_HOST: optional(raw, 'SMTP_HOST') ?? 'localhost',
    SMTP_PORT: smtpPort,
    SMTP_USER: smtpUser,
    SMTP_PASS: smtpPass,
    MAIL_FROM:
      optional(raw, 'MAIL_FROM') ?? 'RALLY Sports <no-reply@rally.store>',
    GEMINI_API_KEY: optional(raw, 'GEMINI_API_KEY'),
    GEMINI_MODEL: optional(raw, 'GEMINI_MODEL'),
    SUPPORT_PHONE: optional(raw, 'SUPPORT_PHONE') ?? '+90 000 000 00 00',
    SUPPORT_EMAIL: optional(raw, 'SUPPORT_EMAIL') ?? 'support@rally.store',
    SUPPORT_HOURS: optional(raw, 'SUPPORT_HOURS') ?? 'weekdays 09:00–18:00',
    SUPPORT_SCHEDULE: supportSchedule,
    SUPPORT_TIMEZONE: supportTimeZone,
    SUPPORT_LINK_SECRET: supportLinkSecret,
    APP_URL: appUrl,
    SUPPORT_UPLOAD_DIR:
      optional(raw, 'SUPPORT_UPLOAD_DIR') ?? 'var/support-uploads',
    STORAGE_DRIVER: parseStorageDriver(optional(raw, 'STORAGE_DRIVER')),
    CATALOGUE_UPLOAD_DIR:
      optional(raw, 'CATALOGUE_UPLOAD_DIR') ?? 'var/catalogue-uploads',
    SUPABASE_CATALOGUE_BUCKET: catalogueBucket,
    SUPABASE_SUPPORT_BUCKET: supportBucket,
  };
}
