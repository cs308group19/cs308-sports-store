/**
 * SCRUM-44 and SCRUM-46. The look of the store's customer emails: black text on white, a lot of
 * white space, no colours, no images, no buttons. One function builds the HTML and one the plain
 * text, both from the same simple parts, top to bottom:
 *
 *   1. the RALLY wordmark            6. label/value blocks (REFUND, BREAKDOWN, REASON)
 *   2. a small heading in capitals   7. "Thank you," and "RALLY"
 *   3. a reference line              8. a small footer: links and two muted lines
 *   4. a greeting and paragraphs
 *   5. a muted note
 *
 * Every value that comes from data (names, products, reasons) is escaped in the HTML.
 */

/** One line of a block: "Tax ... $4.40", or a line with no amount ("Visa **** 4242"). */
export interface EmailRow {
  label: string;
  value?: string;
}

/** A block under a title in capitals, with an optional bold total row and a small footnote. */
export interface EmailBlock {
  title: string;
  rows: EmailRow[];
  total?: EmailRow;
  footnote?: string;
}

/** A footer link to a page of the store, e.g. { label: 'My orders', path: '/orders' }. */
export interface EmailLink {
  label: string;
  path: string;
}

export interface EmailParts {
  subject: string;
  /** The hidden first line that mail apps show next to the subject. */
  preheader: string;
  heading: string;
  reference: string;
  greeting: string;
  paragraphs: string[];
  note?: string;
  blocks: EmailBlock[];
  links: EmailLink[];
}

export const EMAIL_FOOTER_LINES = [
  'This is an automatic email; replies are not read.',
  'RALLY · CS308 Team 19, Sabancı University. Payments are simulated for the course demo.',
];

/** The longest line of the plain-text part, so every mail app shows it without side scrolling. */
export const TEXT_WIDTH = 78;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Text that is safe inside HTML: & < > " and ' become entities. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** A full link to a page of the store. APP_URL has no trailing slash. */
export function storeLink(appUrl: string, path: string): string {
  return `${appUrl}${path}`;
}

const FONT = 'Helvetica, Arial, sans-serif';
const MUTED = '#666666';
const LINE = '1px solid #dddddd';
const SMALL_CAPS =
  'font-size:12px;letter-spacing:3px;text-transform:uppercase;font-weight:bold;';

/** Escaped text with its line breaks kept (a reason can have several lines). */
function htmlText(value: string): string {
  return escapeHtml(value).replace(/\r\n?|\n/g, '<br>');
}

function blockHtml(block: EmailBlock): string {
  const row = (entry: EmailRow, bold: boolean) => {
    const weight = bold ? 'font-weight:bold;' : '';
    const cellStyle = `padding:4px 0;font-size:14px;line-height:20px;${weight}`;
    if (entry.value === undefined) {
      return `<tr><td colspan="2" style="${cellStyle}">${htmlText(entry.label)}</td></tr>`;
    }
    return (
      `<tr><td style="${cellStyle}padding-right:16px;">${htmlText(entry.label)}</td>` +
      `<td align="right" style="${cellStyle}text-align:right;white-space:nowrap;">${escapeHtml(entry.value)}</td></tr>`
    );
  };
  const rows = block.rows.map((entry) => row(entry, false)).join('');
  const total = block.total
    ? `<tr><td colspan="2" style="padding-top:8px;"></td></tr>${row(block.total, true)}`
    : '';
  const footnote = block.footnote
    ? `<tr><td colspan="2" style="padding-top:12px;font-size:12px;line-height:18px;color:${MUTED};">${escapeHtml(block.footnote)}</td></tr>`
    : '';
  return (
    `<tr><td style="border-top:${LINE};padding:24px 0;">` +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    `<tr><td colspan="2" style="${SMALL_CAPS}padding-bottom:12px;">${escapeHtml(block.title)}</td></tr>` +
    rows +
    total +
    footnote +
    '</table></td></tr>'
  );
}

/** The HTML part: tables for the layout (they work in every mail app) and inline styles only. */
export function renderEmailHtml(parts: EmailParts, appUrl: string): string {
  const paragraph = (text: string) =>
    `<tr><td style="padding-bottom:16px;font-size:14px;line-height:22px;">${htmlText(text)}</td></tr>`;
  const links = parts.links
    .map(
      (link) =>
        `<a href="${escapeHtml(storeLink(appUrl, link.path))}" style="color:#000000;text-decoration:underline;">${escapeHtml(link.label)}</a>`,
    )
    .join(' &nbsp;·&nbsp; ');
  const footerLines = EMAIL_FOOTER_LINES.map(
    (line) =>
      `<tr><td style="padding-top:8px;font-size:12px;line-height:18px;color:${MUTED};">${escapeHtml(line)}</td></tr>`,
  ).join('');

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light only">',
    '<meta name="supported-color-schemes" content="light">',
    `<title>${escapeHtml(parts.subject)}</title>`,
    '</head>',
    `<body style="margin:0;padding:0;background:#ffffff;color:#000000;font-family:${FONT};">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#ffffff;">${escapeHtml(parts.preheader)}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;">',
    '<tr><td align="center" style="padding:40px 16px;">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;font-family:${FONT};color:#000000;">`,
    '<tr><td align="center" style="padding-bottom:48px;font-size:28px;font-weight:bold;letter-spacing:8px;">RALLY</td></tr>',
    `<tr><td style="${SMALL_CAPS}padding-bottom:8px;">${escapeHtml(parts.heading)}</td></tr>`,
    `<tr><td style="padding-bottom:32px;font-size:12px;line-height:18px;color:${MUTED};">${escapeHtml(parts.reference)}</td></tr>`,
    paragraph(parts.greeting),
    ...parts.paragraphs.map(paragraph),
    parts.note
      ? `<tr><td style="padding-bottom:16px;font-size:12px;line-height:18px;color:${MUTED};">${htmlText(parts.note)}</td></tr>`
      : '',
    '<tr><td style="padding-bottom:16px;"></td></tr>',
    ...parts.blocks.map(blockHtml),
    `<tr><td style="border-top:${LINE};padding:32px 0;font-size:14px;line-height:22px;">Thank you,<br>RALLY</td></tr>`,
    `<tr><td style="border-top:${LINE};padding-top:24px;font-size:12px;line-height:18px;">${links}</td></tr>`,
    footerLines,
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * One line cut into lines of at most `width` characters, at spaces. A word longer than the width
 * (it never happens with the store's own text) is cut where the line ends.
 */
export function wrapText(line: string, width = TEXT_WIDTH): string[] {
  const lines: string[] = [];
  let current = '';
  for (let word of line.split(/ +/).filter(Boolean)) {
    while (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/** Each line of a text (it may have line breaks of its own), wrapped. */
function wrapped(text: string): string[] {
  return text.split(/\r\n?|\n/).flatMap((line) => wrapText(line));
}

function rowText(entry: EmailRow): string[] {
  return wrapped(
    entry.value === undefined ? entry.label : `${entry.label}: ${entry.value}`,
  );
}

/**
 * The plain-text part, in the same order as the HTML: headings in capitals, a blank line between
 * blocks, one "Label: value" per line, links as full addresses, no line over 78 characters.
 */
export function renderEmailText(parts: EmailParts, appUrl: string): string {
  const sections: string[][] = [
    ['RALLY'],
    [parts.heading.toUpperCase(), ...wrapped(parts.reference)],
    wrapped(parts.greeting),
    ...parts.paragraphs.map(wrapped),
    ...(parts.note ? [wrapped(parts.note)] : []),
    ...parts.blocks.map((block) => [
      block.title.toUpperCase(),
      ...block.rows.flatMap(rowText),
      ...(block.total ? rowText(block.total) : []),
      ...(block.footnote ? wrapped(block.footnote) : []),
    ]),
    ['Thank you,', 'RALLY'],
    parts.links.flatMap((link) =>
      wrapped(`${link.label}: ${storeLink(appUrl, link.path)}`),
    ),
    EMAIL_FOOTER_LINES.flatMap(wrapped),
  ];
  return sections.map((lines) => lines.join('\n')).join('\n\n');
}
