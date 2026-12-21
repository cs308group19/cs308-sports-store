import {
  EMAIL_FOOTER_LINES,
  type EmailParts,
  escapeHtml,
  renderEmailHtml,
  renderEmailText,
  TEXT_WIDTH,
  wrapText,
} from './email-layout.js';

/** SCRUM-44 and SCRUM-46. The one layout of the cancel, refund and rejection emails. */
describe('email layout', () => {
  const appUrl = 'https://shop.rally.test';
  const parts: EmailParts = {
    subject: 'Your refund for return RET-1 has been approved',
    preheader: '$59.40 is refunded for return RET-1.',
    heading: 'REFUND APPROVED',
    reference: 'Return No. RET-1 · Order No. RLY-9',
    greeting: 'Hello Jamie,',
    paragraphs: [
      'We have received the items you returned. You can see the details below.',
    ],
    note: 'Banks can take up to 14 days to show it.',
    blocks: [
      {
        title: 'BREAKDOWN',
        rows: [
          { label: 'Visa **** **** **** 4242' },
          { label: 'Ball × 1', value: '$55.00' },
          { label: 'Tax', value: '$4.40' },
        ],
        total: { label: 'Total', value: '$59.40' },
        footnote: '*Taxes included',
      },
    ],
    links: [
      { label: 'My orders', path: '/orders' },
      { label: 'Help', path: '/support/requests' },
    ],
  };

  it('escapes & < > " and \'', () => {
    expect(escapeHtml(`Tom & "Jerry's" <b>`)).toBe(
      'Tom &amp; &quot;Jerry&#39;s&quot; &lt;b&gt;',
    );
  });

  it('builds a light, phone-sized page with a hidden preheader first', () => {
    const html = renderEmailHtml(parts, appUrl);
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="en">')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
    );
    expect(html).toContain('<meta name="color-scheme" content="light only">');
    expect(html).toContain(`<title>${parts.subject}</title>`);
    const body = html.slice(html.indexOf('<body'));
    expect(body.indexOf('display:none')).toBeLessThan(body.indexOf('RALLY'));
    expect(body).toContain(parts.preheader);
    expect(html).toContain('role="presentation"');
    expect(html).toContain('max-width:560px');
    expect(html).toContain('font-family:Helvetica, Arial, sans-serif;');
  });

  it('has no images, no scripts, no style sheet and no colour but black, white and greys', () => {
    const html = renderEmailHtml(parts, appUrl);
    expect(html).not.toMatch(/<img|<script|<style|<link/);
    const colours = [...html.matchAll(/#[0-9a-f]{6}/gi)].map(([hex]) =>
      hex.toLowerCase(),
    );
    expect(new Set(colours)).toEqual(
      new Set(['#ffffff', '#000000', '#666666', '#dddddd']),
    );
  });

  it('keeps every font at 12px or more, and the body at 14px', () => {
    const html = renderEmailHtml(parts, appUrl);
    const sizes = [...html.matchAll(/font-size:(\d+)px/g)].map(([, size]) =>
      Number(size),
    );
    // The hidden preheader is 1px so it never shows; everything else is readable.
    expect(sizes.filter((size) => size !== 1).every((size) => size >= 12)).toBe(
      true,
    );
    expect(html).toContain(
      'font-size:14px;line-height:22px;">We have received',
    );
  });

  it('writes block titles in capitals, amounts on the right and a bold total', () => {
    const html = renderEmailHtml(parts, appUrl);
    expect(html).toContain(
      'text-transform:uppercase;font-weight:bold;padding-bottom:12px;">BREAKDOWN',
    );
    expect(html).toMatch(
      /<td align="right"[^>]*text-align:right[^>]*>\$4\.40<\/td>/,
    );
    expect(html).toMatch(/font-weight:bold;[^>]*>Total<\/td>/);
    expect(html).toContain('border-top:1px solid #dddddd');
  });

  it('links to the store pages and ends with the muted footer lines', () => {
    const html = renderEmailHtml(parts, appUrl);
    expect(html).toContain('href="https://shop.rally.test/orders"');
    expect(html).toContain('href="https://shop.rally.test/support/requests"');
    for (const line of EMAIL_FOOTER_LINES)
      expect(html).toContain(escapeHtml(line));
  });

  it('escapes everything that comes from data', () => {
    const html = renderEmailHtml(
      {
        ...parts,
        greeting: 'Hello <Jamie>,',
        blocks: [
          {
            title: 'REASON',
            rows: [{ label: '<script>alert("x")</script>\nSecond line' }],
          },
        ],
      },
      appUrl,
    );
    expect(html).toContain(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br>Second line',
    );
    expect(html).toContain('Hello &lt;Jamie&gt;,');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<Jamie>');
  });

  it('writes the text part in the same order, one "Label: value" per line, with full links', () => {
    expect(renderEmailText(parts, appUrl)).toBe(
      [
        'RALLY',
        '',
        'REFUND APPROVED',
        'Return No. RET-1 · Order No. RLY-9',
        '',
        'Hello Jamie,',
        '',
        'We have received the items you returned. You can see the details below.',
        '',
        'Banks can take up to 14 days to show it.',
        '',
        'BREAKDOWN',
        'Visa **** **** **** 4242',
        'Ball × 1: $55.00',
        'Tax: $4.40',
        'Total: $59.40',
        '*Taxes included',
        '',
        'Thank you,',
        'RALLY',
        '',
        'My orders: https://shop.rally.test/orders',
        'Help: https://shop.rally.test/support/requests',
        '',
        'This is an automatic email; replies are not read.',
        'RALLY · CS308 Team 19, Sabancı University. Payments are simulated for the',
        'course demo.',
      ].join('\n'),
    );
  });

  it('never writes a text line over 78 characters, even for a 1000-character reason', () => {
    const longName =
      'Ultra Lightweight Carbon Plated Marathon Racing Shoes Limited Edition Volt';
    const reason =
      'The product was used outdoors and returned without its box. '
        .repeat(17)
        .slice(0, 1000);
    const text = renderEmailText(
      {
        ...parts,
        blocks: [
          {
            title: 'BREAKDOWN',
            rows: [{ label: `${longName} × 1`, value: '$155.00' }],
          },
          { title: 'REASON', rows: [{ label: reason }] },
        ],
      },
      appUrl,
    );
    const lines = text.split('\n');
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(
      TEXT_WIDTH,
    );
    // Nothing is lost: the words come back when the lines are joined again.
    expect(text.replace(/\s+/g, ' ')).toContain(
      reason.trim().replace(/\s+/g, ' '),
    );
    expect(text).not.toMatch(/<[a-z/]/i);
  });

  it('wraps at spaces and cuts only a word longer than a line', () => {
    expect(wrapText('aaa bbb ccc', 7)).toEqual(['aaa bbb', 'ccc']);
    expect(wrapText('x'.repeat(10), 4)).toEqual(['xxxx', 'xxxx', 'xx']);
    expect(wrapText('')).toEqual(['']);
  });
});
