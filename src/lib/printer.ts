import html2canvas from 'html2canvas';
import type { Customer, Invoice, InvoiceItem, ShopSettings, StatementEntry } from '../shared/types.ts';
import {
  formatInrNumber,
  formatInvoiceQty,
  padReceiptLine,
  productLineLabel,
  txDateTime,
} from '../shared/formatters.ts';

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
    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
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
        `  ${formatInvoiceQty(item.qty, item.unit)} x ${Number(item.price).toFixed(2)}`,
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
    padReceiptLine('Due:', `Rs.${formatInrNumber(inv.due)}`),
    '',
    'Thank you! Visit again.',
    settings.upi || ''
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
  lines.push(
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

/** Triggers browser 58mm thermal print stylesheet. */
export function triggerBrowserPrint(): void {
  window.print();
}
