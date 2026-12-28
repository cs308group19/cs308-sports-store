import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import {
  addressLines,
  formatAmount,
  formatDiscount,
  formatInvoiceDate,
  interSafe,
  needsInter,
  pdfSafe,
} from './invoice.format.js';
import type { InvoiceResponse } from './invoice.types.js';

const NAVY = '#071a33';
const MUTED = '#687486';
const LINE = '#e3e8ee';
const GREEN = '#16825d';
const GREEN_BG = '#e5f5ef';
/** The red of the CANCELLED pill on the invoice page. */
const RED = '#b73737';
const RED_BG = '#fbeaea';
const HEAD_BG = '#f1f3f5';

const MARGIN = 40;
const PAGE_WIDTH = 595.28; // A4
const PAGE_HEIGHT = 841.89;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
/** Content stops here; below it a new page starts. */
const PAGE_BOTTOM = PAGE_HEIGHT - 50;
const TABLE_HEADER_HEIGHT = 20;

/** Inter (SIL Open Font License, see fonts/OFL.txt) draws the lines that hold ş, ğ, İ or ı. */
const fontFile = (name: string) =>
  readFileSync(new URL(`./fonts/${name}`, import.meta.url));
const INTER = fontFile('Inter-Regular.ttf');
const INTER_BOLD = fontFile('Inter-Bold.ttf');

/** The loop of the logo, the same drawing as frontend/src/components/ui/Logo.tsx. */
const RIBBON =
  'M30 60 C30 15, 95 15, 120 60 C145 105, 210 105, 210 60 C210 15, 145 15, 120 60 C95 105, 30 105, 30 60';
/** Drawn again on top so the ribbon visibly crosses over itself in the middle. */
const CROSSING =
  'M91.90 32.78 C102.86 38.33, 113.00 47.40, 120.00 60.00 C127.00 72.60, 137.14 81.67, 148.10 87.22';

/** The table columns of the page: #, Product, Model, Qty, List price, Discount, Price paid, Line total. */
const COLUMNS = [
  { title: '#', width: 22, align: 'left' },
  { title: 'PRODUCT', width: 140, align: 'left' },
  { title: 'MODEL', width: 85, align: 'left' },
  { title: 'QTY', width: 30, align: 'right' },
  { title: 'LIST PRICE', width: 70, align: 'right' },
  { title: 'DISCOUNT', width: 52, align: 'right' },
  { title: 'PRICE PAID', width: 58, align: 'right' },
  { title: 'LINE TOTAL', width: 58, align: 'right' },
] as const;

export interface BuildInvoicePdfOptions {
  /** On by default. Tests turn it off to read the text inside the file. */
  compress?: boolean;
}

/** The sentence under the CANCELLED badge, the same as on the invoice page (InvoiceStatus). */
export function cancelledInvoiceNote(paid: boolean): string {
  return paid
    ? 'This order was cancelled and refunded.'
    : 'This order was cancelled. No payment was taken.';
}

/**
 * SCRUM-26. Draws the invoice with the same blocks, in the same order, as the invoice page
 * (frontend/src/pages/customer/Invoice.tsx), from the same InvoiceResponse.
 */
export function buildInvoicePdf(
  invoice: InvoiceResponse,
  options: BuildInvoicePdfOptions = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 0 },
    compress: options.compress ?? true,
    info: {
      Title: `Invoice ${invoice.invoiceNumber}`,
      Author: invoice.seller.name,
      Subject: `Order ${invoice.orderNumber}`,
    },
  });

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.registerFont('Inter', INTER);
  doc.registerFont('Inter-Bold', INTER_BOLD);
  /** The font a line is drawn in, and the line with every character that font can draw. */
  const printable = (
    value: string,
    font: 'Helvetica' | 'Helvetica-Bold' = 'Helvetica',
  ) =>
    needsInter(value)
      ? {
          font: font === 'Helvetica-Bold' ? 'Inter-Bold' : 'Inter',
          text: interSafe(value),
        }
      : { font, text: pdfSafe(value) };

  const money = (value: number) => formatAmount(value, invoice.currency);
  const text = (
    value: string,
    x: number,
    y: number,
    style: {
      font?: 'Helvetica' | 'Helvetica-Bold';
      size?: number;
      color?: string;
      width?: number;
      align?: 'left' | 'right' | 'center';
      spacing?: number;
    } = {},
  ) => {
    const line = printable(value, style.font);
    doc
      .font(line.font)
      .fontSize(style.size ?? 9)
      .fillColor(style.color ?? NAVY)
      .text(line.text, x, y, {
        width: style.width ?? CONTENT_WIDTH,
        align: style.align ?? 'left',
        lineBreak: style.width !== undefined,
        characterSpacing: style.spacing ?? 0,
      });
  };
  const heightOf = (
    value: string,
    width: number,
    size: number,
    font: 'Helvetica' | 'Helvetica-Bold' = 'Helvetica',
  ) => {
    const line = printable(value, font);
    return doc
      .font(line.font)
      .fontSize(size)
      .heightOfString(line.text, { width });
  };
  const rule = (y: number, color = LINE, weight = 0.7) => {
    doc
      .moveTo(MARGIN, y)
      .lineTo(PAGE_WIDTH - MARGIN, y)
      .lineWidth(weight)
      .strokeColor(color)
      .stroke();
  };

  let y = MARGIN;

  // --- Header: the seller on the left; invoice number, date, order number and PAID on the right.
  const loop = doc
    .linearGradient(30, 0, 210, 0)
    .stop(0, '#38B6F0')
    .stop(0.5, '#D83995')
    .stop(1, '#FC734D');
  doc
    .save()
    .translate(MARGIN - 4, y - 1)
    .scale(0.24);
  doc.path(RIBBON).lineWidth(16).lineCap('round').stroke(loop);
  doc.path(CROSSING).lineWidth(24).lineCap('butt').stroke('#ffffff');
  doc.path(CROSSING).lineWidth(16).lineCap('round').stroke(loop);
  doc.restore();
  text('RALLY', MARGIN + 60, y + 3, { size: 15, spacing: 3 });
  text('SPORTS STORE', MARGIN + 60, y + 20, {
    size: 6,
    color: MUTED,
    spacing: 2,
  });

  const sellerWidth = 280;
  let sellerY = y + 44;
  text(invoice.seller.name, MARGIN, sellerY, {
    font: 'Helvetica-Bold',
    size: 9,
    width: sellerWidth,
  });
  sellerY += 13;
  text(invoice.seller.address, MARGIN, sellerY, {
    size: 8,
    color: MUTED,
    width: sellerWidth,
  });
  sellerY += heightOf(invoice.seller.address, sellerWidth, 8) + 3;
  text(
    `${invoice.seller.taxOffice} · Tax no. ${invoice.seller.taxNumber}`,
    MARGIN,
    sellerY,
    { size: 8, color: MUTED, width: sellerWidth },
  );
  sellerY += 12;

  const rightX = PAGE_WIDTH - MARGIN - 200;
  const right = { width: 200, align: 'right' as const };
  text('INVOICE', rightX, y, { size: 7, color: MUTED, ...right });
  text(invoice.invoiceNumber, rightX, y + 11, {
    font: 'Helvetica-Bold',
    size: 13,
    ...right,
  });
  text(formatInvoiceDate(invoice.issuedAt), rightX, y + 30, {
    size: 8,
    color: MUTED,
    ...right,
  });
  text(`Order ${invoice.orderNumber}`, rightX, y + 42, {
    size: 8,
    color: MUTED,
    ...right,
  });
  let headEnd = sellerY;
  // Badges from the right edge leftwards, like the page's pills: PAID, then CANCELLED to its left.
  let badgeRight = PAGE_WIDTH - MARGIN;
  const badge = (
    label: string,
    width: number,
    color: string,
    background: string,
  ) => {
    const x = badgeRight - width;
    doc.roundedRect(x, y + 58, width, 15, 7.5).fill(background);
    text(label, x, y + 62, {
      font: 'Helvetica-Bold',
      size: 8,
      color,
      width,
      align: 'center',
    });
    badgeRight = x - 6;
    headEnd = Math.max(headEnd, y + 73);
  };
  // SCRUM-44: a cancelled paid order still shows PAID, as on the page.
  const cancelled = invoice.status === 'cancelled';
  if (invoice.paid) badge('PAID', 40, GREEN, GREEN_BG);
  if (cancelled) {
    badge('CANCELLED', 64, RED, RED_BG);
    text(cancelledInvoiceNote(invoice.paid), rightX, y + 80, {
      size: 8,
      color: MUTED,
      ...right,
    });
    headEnd = Math.max(headEnd, y + 90);
  }
  y = headEnd + 12;
  rule(y);
  y += 16;

  // --- BILLED TO and DELIVER TO.
  const colWidth = (CONTENT_WIDTH - 20) / 2;
  const deliverX = MARGIN + colWidth + 20;
  const billedLines = [
    invoice.billedTo.email,
    ...addressLines(invoice.billedTo.address, null, null),
  ];
  const deliverLines = addressLines(
    invoice.deliverTo.address,
    invoice.deliverTo.postalCode,
    invoice.deliverTo.city,
  );
  const drawAddressHead = () => {
    text('BILLED TO', MARGIN, y, { size: 7, color: MUTED });
    text('DELIVER TO', deliverX, y, { size: 7, color: MUTED });
    y += 12;
  };
  drawAddressHead();
  text(invoice.billedTo.name, MARGIN, y, {
    font: 'Helvetica-Bold',
    size: 9,
    width: colWidth,
  });
  text(invoice.deliverTo.recipient, deliverX, y, {
    font: 'Helvetica-Bold',
    size: 9,
    width: colWidth,
  });
  y +=
    Math.max(
      heightOf(invoice.billedTo.name, colWidth, 9, 'Helvetica-Bold'),
      heightOf(invoice.deliverTo.recipient, colWidth, 9, 'Helvetica-Bold'),
    ) + 3;
  const detailStyle = { size: 8, color: MUTED, width: colWidth };
  const addressRowCount = Math.max(billedLines.length, deliverLines.length);
  for (let index = 0; index < addressRowCount; index++) {
    const billed = billedLines[index] ?? '';
    const deliver = deliverLines[index] ?? '';
    const rowHeight =
      Math.max(heightOf(billed, colWidth, 8), heightOf(deliver, colWidth, 8)) +
      2;
    if (y + rowHeight > PAGE_BOTTOM) {
      doc.addPage();
      y = MARGIN;
      drawAddressHead();
    }
    if (billed) text(billed, MARGIN, y, detailStyle);
    if (deliver) text(deliver, deliverX, y, detailStyle);
    y += rowHeight;
  }
  y += 14;

  // --- Items table.
  const drawTableHead = () => {
    doc.rect(MARGIN, y, CONTENT_WIDTH, TABLE_HEADER_HEIGHT).fill(HEAD_BG);
    let x = MARGIN;
    for (const column of COLUMNS) {
      text(column.title, x + 6, y + 7, {
        font: 'Helvetica-Bold',
        size: 6.5,
        color: MUTED,
        width: column.width - 12,
        align: column.align,
      });
      x += column.width;
    }
    y += TABLE_HEADER_HEIGHT;
  };
  if (invoice.items.length === 0) {
    if (y + TABLE_HEADER_HEIGHT > PAGE_BOTTOM) {
      doc.addPage();
      y = MARGIN;
    }
    drawTableHead();
  }
  invoice.items.forEach((item, index) => {
    const cells = [
      String(index + 1),
      item.size ? `${item.name} (Size ${item.size})` : item.name,
      item.model ?? '-',
      String(item.quantity),
      money(item.unitListPrice),
      formatDiscount(item.discountRate),
      money(item.unitPricePaid),
      money(item.lineTotal),
    ];
    const rowHeight =
      Math.max(
        ...cells.map((cell, i) => heightOf(cell, COLUMNS[i].width - 12, 8)),
      ) + 14;
    const headerHeight = index === 0 ? TABLE_HEADER_HEIGHT : 0;
    if (y + headerHeight + rowHeight > PAGE_BOTTOM) {
      doc.addPage();
      y = MARGIN;
      drawTableHead();
    } else if (index === 0) {
      drawTableHead();
    }
    let x = MARGIN;
    cells.forEach((cell, i) => {
      text(cell, x + 6, y + 7, {
        size: 8,
        width: COLUMNS[i].width - 12,
        align: COLUMNS[i].align,
      });
      x += COLUMNS[i].width;
    });
    y += rowHeight;
    rule(y);
  });
  y += 14;

  // --- Totals box: Subtotal, Discounts, Delivery, Tax (8%), TOTAL PAID (TOTAL when not paid).
  const totalsRows: Array<[string, string]> = [
    ['Subtotal', money(invoice.subtotal)],
    [
      'Discounts',
      invoice.discountTotal > 0 ? `-${money(invoice.discountTotal)}` : money(0),
    ],
    ['Delivery', invoice.deliveryFee > 0 ? money(invoice.deliveryFee) : 'Free'],
    ['Tax (8%)', money(invoice.tax)],
  ];
  const footerHeight = 70;
  if (y + totalsRows.length * 20 + 34 + footerHeight > PAGE_BOTTOM) {
    doc.addPage();
    y = MARGIN;
  }
  const totalsWidth = 230;
  const totalsX = PAGE_WIDTH - MARGIN - totalsWidth;
  for (const [label, value] of totalsRows) {
    text(label, totalsX, y, { size: 9, width: totalsWidth / 2 });
    text(value, totalsX + totalsWidth / 2, y, {
      font: 'Helvetica-Bold',
      size: 9,
      width: totalsWidth / 2,
      align: 'right',
    });
    y += 20;
  }
  doc
    .moveTo(totalsX, y - 4)
    .lineTo(PAGE_WIDTH - MARGIN, y - 4)
    .lineWidth(1.5)
    .strokeColor(NAVY)
    .stroke();
  text(invoice.paid ? 'TOTAL PAID' : 'TOTAL', totalsX, y + 4, {
    font: 'Helvetica-Bold',
    size: 11,
    width: totalsWidth / 2,
  });
  text(money(invoice.total), totalsX + totalsWidth / 2, y + 4, {
    font: 'Helvetica-Bold',
    size: 11,
    width: totalsWidth / 2,
    align: 'right',
  });
  y += 38;

  // --- Footer: how it was paid and, unless the order was cancelled, the returns promise.
  rule(y);
  y += 12;
  const { payment } = invoice;
  if (payment) {
    const paidBy = `Paid by ${payment.cardBrand ?? 'card'} •••• ${payment.cardLast4 ?? '----'}`;
    text(
      payment.transactionRef
        ? `${paidBy} · Ref ${payment.transactionRef}`
        : paidBy,
      MARGIN,
      y,
      { size: 8, color: MUTED },
    );
    y += 14;
  }
  if (!cancelled) {
    text('Returns accepted within 30 days of purchase.', MARGIN, y, {
      size: 8,
      color: MUTED,
    });
  }

  doc.end();
  return done;
}

/** The download name: the invoice number, with nothing that could break a header. */
export function invoicePdfFilename(invoiceNumber: string): string {
  return `${invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
}
