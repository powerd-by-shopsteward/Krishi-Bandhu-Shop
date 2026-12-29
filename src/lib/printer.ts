import html2canvas from 'html2canvas';
import type { Customer, Invoice, InvoiceItem, ShopSettings, StatementEntry } from '../shared/types.ts';
import {
  formatInrNumber,
  formatInvoiceQty,
  formatUnitRate,
  padReceiptLine,
  productLineLabel,
  txDateTime,
} from '../shared/formatters.ts';

const UNSUPPORTED_COLOR_FN_RE = /\b(?:oklch|oklab|lch|lab|color-mix|color)\s*\(/i;

function createColorConverter(): (raw: string) => string {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const cache = new Map<string, string>();

  return (raw: string): string => {
    const key = raw.trim();
    const cached = cache.get(key);
    if (cached) return cached;
    if (!ctx) return 'rgba(0, 0, 0, 0)';
    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(0, 0, 0, 0)';
      ctx.fillStyle = key;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      const alpha = Math.round((a / 255) * 1000) / 1000;
      const rgba = alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
      cache.set(key, rgba);
      return rgba;
    } catch {
      return 'rgba(0, 0, 0, 0)';
    }
  };
}

/** Replaces every oklch/oklab/lch/lab/color-mix/color(...) expression in a CSS string with rgba(). */
function sanitizeCssColors(cssText: string, toRgba: (raw: string) => string): string {
  if (!UNSUPPORTED_COLOR_FN_RE.test(cssText)) return cssText;

  let out = '';
  let i = 0;
  const len = cssText.length;

  while (i < len) {
    UNSUPPORTED_COLOR_FN_RE.lastIndex = 0;
    const match = UNSUPPORTED_COLOR_FN_RE.exec(cssText.slice(i));
    if (!match) {
      out += cssText.slice(i);
      break;
    }
    const start = i + match.index;
    out += cssText.slice(i, start);

    // Find the matching closing parenthesis (supports nested parens like color-mix(in oklch, ...))
    const openParen = cssText.indexOf('(', start);
    let depth = 0;
    let end = openParen;
    while (end < len) {
      if (cssText[end] === '(') depth++;
      else if (cssText[end] === ')') {
        depth--;
        if (depth === 0) {
          end++;
          break;
        }
      }
      end++;
    }

    const expr = cssText.slice(start, end);
    out += toRgba(expr);
    i = end;
  }

  return out;
}

const COLOR_PROPS = [
  'color',
  'background-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'text-decoration-color',
  'fill',
  'stroke',
  'caret-color',
  'box-shadow',
  'text-shadow',
  'background-image',
] as const;

/** Shares an HTML receipt DOM element as a crisp PNG image via Web Share API or downloads it. */
export async function shareElementAsImage(
  element: HTMLElement,
  fileName: string,
  title: string
): Promise<'shared' | 'downloaded' | 'aborted'> {
  const prevWidth = element.style.width;
  const prevPadding = element.style.padding;
  const prevBg = element.style.background;

  element.style.width = '480px';
  element.style.padding = '20px';
  element.style.background = '#ffffff';

  try {
    const toRgba = createColorConverter();
    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      onclone: (clonedDoc, clonedEl) => {
        // 1. Render receipt cleanly on light paper even when the owner is in dark mode
        clonedDoc.documentElement.classList.remove('dark');
        clonedDoc.body.style.backgroundColor = '#ffffff';
        clonedDoc.body.style.color = '#0f172a';

        // 2. Capture true browser-resolved colors BEFORE sanitizing stylesheets so var()/color-mix() stay accurate
        const captured: Array<{ el: HTMLElement | SVGElement; prop: string; val: string }> = [];
        const view = clonedDoc.defaultView;
        if (view) {
          const nodes: Element[] = [
            clonedDoc.documentElement,
            clonedDoc.body,
            clonedEl,
            ...Array.from(clonedEl.querySelectorAll('*')),
          ];
          for (const node of nodes) {
            if (!(node instanceof HTMLElement || node instanceof SVGElement)) continue;
            const computed = view.getComputedStyle(node);
            for (const prop of COLOR_PROPS) {
              const val = computed.getPropertyValue(prop);
              if (val && UNSUPPORTED_COLOR_FN_RE.test(val)) {
                captured.push({ el: node, prop, val: sanitizeCssColors(val, toRgba) });
              }
            }
          }
        }

        // 3. Rewrite Tailwind v4 oklch/oklab/color-mix tokens inside cloned <style> tags
        clonedDoc.querySelectorAll('style').forEach((styleEl) => {
          if (styleEl.textContent && UNSUPPORTED_COLOR_FN_RE.test(styleEl.textContent)) {
            styleEl.textContent = sanitizeCssColors(styleEl.textContent, toRgba);
          }
        });

        // 4. Rewrite same-origin linked stylesheets (production Vite bundles) in the cloned document
        const sheets = Array.from(clonedDoc.styleSheets);
        for (const sheet of sheets) {
          const owner = sheet.ownerNode;
          if (!(owner instanceof HTMLLinkElement)) continue;
          try {
            const rules = sheet.cssRules;
            let cssText = '';
            for (let r = 0; r < rules.length; r++) {
              cssText += rules[r].cssText + '\n';
            }
            if (UNSUPPORTED_COLOR_FN_RE.test(cssText)) {
              const replacement = clonedDoc.createElement('style');
              replacement.textContent = sanitizeCssColors(cssText, toRgba);
              owner.replaceWith(replacement);
            }
          } catch {
            // Skip cross-origin stylesheets that block cssRules reading
          }
        }

        // 5. Apply exact captured rgba inline values so nothing turns transparent
        for (const item of captured) {
          item.el.style.setProperty(item.prop, item.val, 'important');
        }
      },
    });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Could not generate image');

    const file = new File([blob], fileName, { type: 'image/png' });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title, text: 'Here is your invoice.' });
        return 'shared';
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return 'aborted';
        throw err;
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    return 'downloaded';
  } finally {
    element.style.width = prevWidth;
    element.style.padding = prevPadding;
    element.style.background = prevBg;
  }
}

/** Builds plain-text ESC/POS receipt content for 58mm thermal printers (32 columns). */
export function buildEscPosInvoiceText(
  settings: ShopSettings,
  inv: Invoice,
  items: InvoiceItem[],
  cust: Customer | null
): string {
  const lines: string[] = [
    settings.shop_name,
    settings.owner_name,
    settings.address,
  ];
  if (settings.phone) lines.push(`Ph: ${settings.phone}`);
  lines.push(
    '--------------------------------',
    padReceiptLine('Invoice:', inv.invoice_no),
    padReceiptLine('Date:', txDateTime(inv as unknown as Record<string, unknown>, 'invoice_date')),
    padReceiptLine('Customer:', cust?.name || 'Walk-in'),
    '--------------------------------',
    padReceiptLine('Item', 'Amount'),
    '--------------------------------'
  );
  for (const item of items) {
    lines.push(productLineLabel(item).substring(0, 32));
    lines.push(
      padReceiptLine(
        `  ${formatInvoiceQty(item.qty, item.unit)} x ${formatUnitRate(item.price)}`,
        Number(item.total).toFixed(2)
      )
    );
  }
  lines.push(
    '--------------------------------',
    padReceiptLine('Subtotal:', `Rs.${formatInrNumber(inv.subtotal)}`)
  );
  if (Number(inv.discount) > 0) {
    lines.push(padReceiptLine('Discount:', `-Rs.${formatInrNumber(inv.discount)}`));
  }
  lines.push(
    padReceiptLine('Total:', `Rs.${formatInrNumber(inv.total)}`),
    padReceiptLine('Paid:', `Rs.${formatInrNumber(inv.paid)}`),
    padReceiptLine('Due:', `Rs.${formatInrNumber(inv.due)}`)
  );
  if (Number(inv.due) <= 0 && Number(inv.total) > 0) {
    lines.push('--------------------------------', '         [ FULL PAID ]');
  }
  lines.push(
    '',
    'Thank you! Visit again.',
    Number(inv.due) > 0 ? settings.upi || '' : ''
  );
  return lines.join('\n') + '\n\n\n';
}

export function buildEscPosStatementText(
  settings: ShopSettings,
  cust: Customer,
  statement: StatementEntry[]
): string {
  const lines: string[] = [
    settings.shop_name,
    settings.owner_name,
    settings.address,
    '--------------------------------',
    'CUSTOMER STATEMENT',
    `Name: ${cust.name}`,
  ];
  if (cust.phone) lines.push(`Phone: ${cust.phone}`);
  if (cust.farmer_id) lines.push(`Farmer ID: ${cust.farmer_id}`);
  lines.push(
    '--------------------------------',
    padReceiptLine('Total Bought:', `Rs.${formatInrNumber(cust.total_bought)}`),
    padReceiptLine('Total Paid:', `Rs.${formatInrNumber(cust.total_paid)}`),
    padReceiptLine('Overall Due:', `Rs.${formatInrNumber(cust.due)}`),
    '--------------------------------',
    padReceiptLine('Date  Ref', 'Amount'),
    '--------------------------------'
  );
  if (statement.length === 0) {
    lines.push('No transactions');
  } else {
    for (const t of statement) {
      const amt = t.debit ? t.debit.toFixed(2) : `-${t.credit.toFixed(2)}`;
      const left = `${t.date.slice(5)} ${t.ref}`;
      if (left.length > 20) {
        lines.push(left.substring(0, 20));
        lines.push(padReceiptLine('', amt));
      } else {
        lines.push(padReceiptLine(left, amt));
      }
    }
  }
  lines.push(
    '--------------------------------',
    padReceiptLine('CURRENT DUE:', `Rs.${formatInrNumber(cust.due)}`),
    '',
    'Thank you! Visit again.'
  );
  return lines.join('\n') + '\n\n\n';
}

function escapeHtml(s: string | number | null | undefined): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  );
}

function waitForIframeImages(doc: Document, timeoutMs = 4000): Promise<void> {
  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((res) => {
            if (img.complete && img.naturalWidth > 0) {
              res();
              return;
            }
            img.addEventListener('load', () => res(), { once: true });
            img.addEventListener('error', () => res(), { once: true });
          })
      )
    ).then(() => {
      window.clearTimeout(timer);
      finish();
    });
  });
}

/**
 * Prints a crisp, pure-monochrome 58mm thermal receipt via an isolated hidden iframe.
 * Guarantees the shop logo and UPI QR code finish loading before invoking the print dialog,
 * and avoids the blank-page / dark-mode / clipping issues of window.print() on the app shell.
 */
export async function printThermal58mm(
  settings: ShopSettings,
  inv: Invoice,
  items: InvoiceItem[],
  cust: Customer | null,
  qrDataUrl?: string
): Promise<void> {
  const rawLogo = (settings.logo || '').trim();
  const hasLogo = Boolean(rawLogo);
  const logoSrc = hasLogo
    ? /^data:/i.test(rawLogo)
      ? rawLogo
      : (() => {
          try {
            return new URL(rawLogo, window.location.href).href;
          } catch {
            return rawLogo;
          }
        })()
    : '';
  const dateLabel = txDateTime(inv as unknown as Record<string, unknown>, 'invoice_date');

  const itemsHtml =
    items.length === 0
      ? `<tr><td colspan="3" class="empty">${escapeHtml(inv.notes || 'Balance adjustment entry')}</td></tr>`
      : items
          .map(
            (it) => `<tr>
              <td class="col-item">
                <div class="item-name">${escapeHtml(productLineLabel(it))}</div>
                <div class="item-rate">@ Rs.${formatUnitRate(it.price)}</div>
              </td>
              <td class="col-qty">${escapeHtml(formatInvoiceQty(it.qty, it.unit))}</td>
              <td class="col-amt">${Number(it.total).toFixed(2)}</td>
            </tr>`
          )
          .join('');

  const discountHtml =
    Number(inv.discount) > 0
      ? `<div class="row"><span>Discount:</span><span>-Rs.${escapeHtml(formatInrNumber(inv.discount))}</span></div>`
      : '';

  const notesHtml = inv.notes
    ? `<div class="notes">Note: ${escapeHtml(inv.notes)}</div>`
    : '';

  const qrHtml =
    qrDataUrl && Number(inv.due) > 0
      ? `<div class="qr-block">
          <div class="qr-title">Scan to Pay via UPI</div>
          <img class="qr-img" src="${qrDataUrl}" alt="UPI QR" />
          ${settings.upi ? `<div class="qr-upi">${escapeHtml(settings.upi)}</div>` : ''}
          <div class="qr-amt">Due: Rs.${escapeHtml(formatInrNumber(inv.due))}</div>
        </div>`
      : '';

  const paidStampHtml =
    Number(inv.due) <= 0 && Number(inv.total) > 0
      ? `<div class="paid-stamp-wrap"><div class="paid-stamp">FULL PAID</div></div>`
      : '';

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(inv.invoice_no)}</title>
  <style>
    @page {
      size: 58mm auto;
      margin: 0mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      width: 58mm;
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'Courier New', ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9.5px;
      line-height: 1.32;
    }
    .receipt {
      width: 52mm;
      margin: 0 auto;
      padding: 2mm 1mm 7mm;
    }
    .center { text-align: center; }
    .logo {
      display: block;
      max-width: 34mm;
      max-height: 18mm;
      width: auto;
      height: auto;
      margin: 0 auto 2mm;
      object-fit: contain;
      filter: grayscale(100%) contrast(1.35);
    }
    .shop-name {
      font-size: 13px;
      font-weight: 900;
      letter-spacing: 0.2px;
      margin-bottom: 0.6mm;
      word-wrap: break-word;
    }
    .meta-line {
      font-size: 8.5px;
      word-wrap: break-word;
    }
    .divider {
      border-top: 1px dashed #000000;
      margin: 2mm 0;
    }
    .divider-solid {
      border-top: 1.2px solid #000000;
      margin: 1.6mm 0;
    }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 2mm;
      font-size: 9px;
      margin-bottom: 0.6mm;
      font-variant-numeric: tabular-nums;
    }
    .row .val {
      text-align: right;
      font-weight: 700;
      word-break: break-word;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.8px;
      font-variant-numeric: tabular-nums;
    }
    thead th {
      border-bottom: 1px solid #000000;
      padding: 1mm 0;
      font-weight: 900;
      text-align: left;
    }
    thead th.col-qty,
    thead th.col-amt { text-align: right; }
    tbody td {
      padding: 1.1mm 0;
      vertical-align: top;
      border-bottom: 0.5px dotted #000000;
    }
    tbody tr:last-child td { border-bottom: none; }
    .col-item { width: 54%; padding-right: 1mm; word-wrap: break-word; }
    .item-name { font-weight: 700; }
    .item-rate { font-size: 8px; }
    .col-qty { width: 22%; text-align: right; white-space: nowrap; }
    .col-amt { width: 24%; text-align: right; white-space: nowrap; font-weight: 700; }
    .empty { text-align: center; padding: 2mm 0; font-style: italic; }
    .total-row {
      display: flex;
      justify-content: space-between;
      font-size: 11.5px;
      font-weight: 900;
      margin: 1mm 0;
      font-variant-numeric: tabular-nums;
    }
    .due-row {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      font-weight: 900;
      margin-top: 0.6mm;
      font-variant-numeric: tabular-nums;
    }
    .notes {
      border-top: 1px dashed #000000;
      margin-top: 2mm;
      padding-top: 1.5mm;
      font-size: 8.5px;
      word-wrap: break-word;
    }
    .qr-block {
      border-top: 1px dashed #000000;
      margin-top: 2mm;
      padding-top: 2mm;
      text-align: center;
    }
    .qr-title { font-weight: 900; font-size: 9px; margin-bottom: 1mm; }
    .qr-img {
      display: block;
      width: 30mm;
      height: 30mm;
      margin: 0 auto 1mm;
      image-rendering: pixelated;
    }
    .qr-upi { font-size: 8px; word-break: break-all; }
    .qr-amt { font-size: 9.5px; font-weight: 900; margin-top: 0.5mm; }
    .paid-stamp-wrap {
      border-top: 1px dashed #000000;
      margin-top: 2.2mm;
      padding-top: 2.2mm;
      text-align: center;
    }
    .paid-stamp {
      display: inline-block;
      border: 2px solid #000000;
      padding: 1mm 3.5mm;
      font-size: 11px;
      font-weight: 900;
      letter-spacing: 1.5px;
      transform: rotate(-2deg);
    }
    .footer {
      border-top: 1px dashed #000000;
      margin-top: 2.5mm;
      padding-top: 1.8mm;
      text-align: center;
      font-size: 8.8px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      ${hasLogo ? `<img class="logo" src="${escapeHtml(logoSrc)}" alt="Logo" />` : ''}
      <div class="shop-name">${escapeHtml(settings.shop_name)}</div>
      ${settings.owner_name ? `<div class="meta-line">${escapeHtml(settings.owner_name)}</div>` : ''}
      ${settings.address ? `<div class="meta-line">${escapeHtml(settings.address)}</div>` : ''}
      ${settings.phone ? `<div class="meta-line">Ph: ${escapeHtml(settings.phone)}</div>` : ''}
      ${settings.license ? `<div class="meta-line">Lic: ${escapeHtml(settings.license)}</div>` : ''}
    </div>

    <div class="divider"></div>

    <div class="row"><span>Invoice:</span><span class="val">${escapeHtml(inv.invoice_no)}</span></div>
    <div class="row"><span>Date:</span><span class="val">${escapeHtml(dateLabel)}</span></div>
    <div class="row"><span>Customer:</span><span class="val">${escapeHtml(cust?.name || 'Walk-in')}</span></div>
    ${cust?.phone ? `<div class="row"><span>Phone:</span><span class="val">${escapeHtml(cust.phone)}</span></div>` : ''}

    <div class="divider"></div>

    <table>
      <thead>
        <tr>
          <th class="col-item">Item</th>
          <th class="col-qty">Qty</th>
          <th class="col-amt">Amt</th>
        </tr>
      </thead>
      <tbody>${itemsHtml}</tbody>
    </table>

    <div class="divider"></div>

    <div class="row"><span>Subtotal:</span><span>Rs.${escapeHtml(formatInrNumber(inv.subtotal))}</span></div>
    ${discountHtml}
    <div class="divider-solid"></div>
    <div class="total-row"><span>TOTAL:</span><span>Rs.${escapeHtml(formatInrNumber(inv.total))}</span></div>
    <div class="row"><span>Paid:</span><span>Rs.${escapeHtml(formatInrNumber(inv.paid))}</span></div>
    <div class="due-row"><span>Balance Due:</span><span>Rs.${escapeHtml(formatInrNumber(inv.due))}</span></div>

    ${notesHtml}
    ${qrHtml}
    ${paidStampHtml}

    <div class="footer">Thank you! Visit again.</div>
  </div>
</body>
</html>`;

  const oldFrame = document.getElementById('kb-thermal-print-frame');
  if (oldFrame) oldFrame.remove();

  const frame = document.createElement('iframe');
  frame.id = 'kb-thermal-print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '58mm';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.opacity = '0';
  frame.style.pointerEvents = 'none';
  document.body.appendChild(frame);

  const doc = frame.contentDocument || frame.contentWindow?.document;
  if (!doc || !frame.contentWindow) {
    frame.remove();
    window.print();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  await waitForIframeImages(doc);
  await new Promise((r) => setTimeout(r, 80));

  // Measure rendered receipt height and inject an explicit Portrait 58mm page height
  // so Chrome/Brave/Edge stops falling back to Landscape letter/A4 preview.
  const receiptEl = doc.querySelector('.receipt') as HTMLElement | null;
  if (receiptEl) {
    const pxHeight = receiptEl.getBoundingClientRect().height || receiptEl.scrollHeight || 360;
    const heightMm = Math.max(80, Math.ceil((pxHeight * 25.4) / 96) + 8);
    const pageStyle = doc.createElement('style');
    pageStyle.textContent = `@page { size: 58mm ${heightMm}mm; margin: 0mm; }`;
    doc.head.appendChild(pageStyle);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  frame.contentWindow.focus();
  frame.contentWindow.print();

  window.setTimeout(() => {
    frame.remove();
  }, 60_000);
}

/** Triggers browser 58mm thermal print stylesheet. */
export function triggerBrowserPrint(): void {
  window.print();
}
