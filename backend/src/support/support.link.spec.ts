import { createHmac } from 'node:crypto';
import { fakeConfig } from '../../test/helpers/test-env.js';
import {
  GuestLinks,
  isLinkExpired,
  LINK_VALID_AFTER_CLOSE_MS,
} from './support.link.js';

const SECRET = 'a-support-link-secret-of-enough-length';
const links = new GuestLinks(
  fakeConfig({
    SUPPORT_LINK_SECRET: SECRET,
    APP_URL: 'https://shop.example.com',
  }),
);

describe('the private link to a guest request', () => {
  it('is an HMAC-SHA256 of the id and its purpose', () => {
    expect(links.sign(7n)).toBe(
      createHmac('sha256', SECRET).update('guest-link:7').digest('base64url'),
    );
  });

  it('is built on the configured address', () => {
    expect(links.url(7n)).toBe(
      `https://shop.example.com/support/requests/7?t=${links.sign(7n)}`,
    );
  });

  it('accepts only the signature of that request', () => {
    expect(links.verify(7n, links.sign(7n))).toBe(true);
    expect(links.verify(8n, links.sign(7n))).toBe(false);
  });

  it.each([
    '',
    'x',
    'a'.repeat(43),
    `${links.sign(7n)}A`,
    links.sign(7n).slice(1),
  ])('refuses %j', (signature) => {
    expect(links.verify(7n, signature)).toBe(false);
  });

  it('refuses a signature made with another secret', () => {
    const other = new GuestLinks(
      fakeConfig({
        SUPPORT_LINK_SECRET: `${SECRET}!`,
        APP_URL: 'https://shop.example.com',
      }),
    );
    expect(links.verify(7n, other.sign(7n))).toBe(false);
  });

  it('works for 30 days after the request is closed', () => {
    const closedAt = new Date('2026-12-01T00:00:00Z');
    const after = (ms: number) => new Date(closedAt.getTime() + ms);

    expect(LINK_VALID_AFTER_CLOSE_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(isLinkExpired(closedAt, after(0))).toBe(false);
    expect(isLinkExpired(closedAt, after(LINK_VALID_AFTER_CLOSE_MS))).toBe(
      false,
    );
    expect(isLinkExpired(closedAt, after(LINK_VALID_AFTER_CLOSE_MS + 1))).toBe(
      true,
    );
  });

  it('does not expire while the request is open or solved', () => {
    expect(isLinkExpired(null, new Date('2030-01-01'))).toBe(false);
  });
});
