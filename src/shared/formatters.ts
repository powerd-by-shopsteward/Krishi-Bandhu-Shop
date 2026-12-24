import type { InvoiceItem, ShopSettings } from './types.ts';

export function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isFutureDate(dateStr?: string | null): boolean {
  return Boolean(dateStr && dateStr > todayStr());
}

export function txDate(
  record: Record<string, unknown> | null | undefined,
  key: string
): string {
  if (!record) return '';
  const direct = record[key];
  if (typeof direct === 'string' && direct.length > 0) return direct.slice(0, 10);
  const createdAt = record.created_at;
  if (typeof createdAt === 'string' && createdAt.length > 0) return createdAt.slice(0, 10);
  return '';
}

export function fmtDate(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const s = String(dateStr).slice(0, 10);
  const parsed = new Date(s + 'T00:00:00');
  if (Number.isNaN(parsed.getTime())) return s;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function txDateTime(
  record: Record<string, unknown> | null | undefined,
  key: string
): string {
  if (!record) return '-';
  const d = txDate(record, key);
  if (!d) return '-';
  const time = typeof record.tx_time === 'string' && record.tx_time ? ` ${record.tx_time}` : '';
  return `${fmtDate(d)}${time}`;
}

export function enteredOnLabel(createdAt?: string | null): string {
  if (!createdAt) return '';
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  return (
    'Entered: ' +
    d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ' ' +
    d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  );
}

/** Formats numbers cleanly in Indian numbering system (e.g., 1,25,000.00). */
export function formatInrNumber(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  const neg = num < 0;
  const fixed = Math.abs(num).toFixed(2);
  const [rawInt, decPart] = fixed.split('.');
  let intPart = rawInt;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3);
    intPart = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3;
  }
  return `${neg ? '-' : ''}${intPart}.${decPart}`;
}

export function formatRupees(value: number | string | null | undefined): string {
  return `₹${formatInrNumber(value)}`;
}

export function formatNum(value: number | string | null | undefined): string {
  const v = Number(value || 0);
  return v % 1 === 0 ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
}

/** Formats unit rates with at least 2 decimals and up to 4 exact decimals (e.g. 0.016, 0.09, 120.00). */
export function formatUnitRate(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0.00';
  const rounded4 = Math.round(num * 10000) / 10000;
  const fixed4 = rounded4.toFixed(4);
  const trimmed = fixed4.replace(/0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return `${trimmed}.00`;
  const decLen = trimmed.length - dotIdx - 1;
  return decLen < 2 ? `${trimmed}${'0'.repeat(2 - decLen)}` : trimmed;
}

/** Converts 1200 gram -> 1.2 kg, 1500 ml -> 1.5 lit, pluralizes pack units. */
export function formatInvoiceQty(qty: number | string, unit?: string | null): string {
  const q = Number(qty);
  if (!unit) return String(q);
  const u = String(unit).toLowerCase();

  if (u === 'gram' && q >= 1000) {
    return `${(q / 1000).toFixed(3).replace(/\.?0+$/, '')} kg`;
  }
  if (u === 'ml' && q >= 1000) {
    return `${(q / 1000).toFixed(3).replace(/\.?0+$/, '')} lit`;
  }
  if (u === 'bottle') return `${q} ${q === 1 ? 'bottle' : 'bottles'}`;
  if (u === 'bag') return `${q} ${q === 1 ? 'bag' : 'bags'}`;
  if (u === 'piece') return `${q} ${q === 1 ? 'piece' : 'pieces'}`;
  if (u === 'jar') return `${q} ${q === 1 ? 'jar' : 'jars'}`;
  return `${q} ${u}`;
}

export function productLineLabel(line: Pick<InvoiceItem, 'product_name' | 'dual' | 'unit' | 'pack_unit' | 'pack_size' | 'base_unit'>): string {
  if (line.dual) {
    if (line.unit === line.pack_unit) {
      return `${line.product_name} - ${formatNum(line.pack_size)} ${line.base_unit || ''}`.trim();
    }
    return `${line.product_name} - ${line.unit || ''}`.trim();
  }
  return line.unit ? `${line.product_name} - ${line.unit}` : line.product_name;
}

export function buildUpiLink(settings: Pick<ShopSettings, 'upi' | 'owner_name' | 'shop_name'>, amount: number, note?: string): string {
  const params = new URLSearchParams({
    pa: settings.upi,
    pn: settings.owner_name,
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: note || settings.shop_name,
  });
  return `upi://pay?${params.toString()}`;
}

export function buildWhatsAppLink(phone: string, message: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function buildShareUrl(token?: string | null): string {
  if (!token) return '';
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    return `${window.location.origin}${window.location.pathname}#/c/${token}`;
  }
  return '';
}

export function buildDueReminderMessage(
  settings: ShopSettings,
  name: string,
  due: number,
  invoiceNo?: string | null,
  shareToken?: string | null
): string {
  const amt = Number(due).toFixed(2);
  const invLine = invoiceNo ? `\nইনভয়েস: ${invoiceNo}` : '';
  const shareUrl = buildShareUrl(shareToken);
  const shareLine = shareUrl
    ? `\n\nআপনার সব লেনদেন ও পেমেন্ট দেখতে ক্লিক করুন:\n${shareUrl}`
    : shareToken
      ? '\n\nআপনার লেনদেন দেখতে লিংক চাইলে আমাদের সাথে যোগাযোগ করুন।'
      : '';
  return `নমস্কার ${name}\n\n${settings.shop_name}-এ আপনার বাকি রয়েছে ₹${amt}।${invLine}\n\nUPI: ${settings.upi}\n\n${buildUpiLink(settings, due, 'Due from ' + name)}${shareLine}\n\nঅনুগ্রহ করে দ্রুত পরিশোধ করুন।\n\nধন্যবাদ।\n${settings.owner_name}\n${settings.shop_name}\n${settings.address}`;
}

export function buildInvoiceWhatsAppMessage(
  settings: ShopSettings,
  name: string,
  invoiceNo: string,
  total: number,
  due: number,
  shareToken?: string | null
): string {
  const lines = [`নমস্কার ${name}`, '', `আপনার ইনভয়েস: ${invoiceNo}`, `মোট: ₹${Number(total).toFixed(2)}`];
  if (due > 0) {
    lines.push(
      `বাকি: ₹${Number(due).toFixed(2)}`,
      '',
      `UPI: ${settings.upi}`,
      buildUpiLink(settings, due, `Invoice ${invoiceNo}`)
    );
  } else {
    lines.push('সম্পূর্ণ পরিশোধিত');
  }
  const shareUrl = buildShareUrl(shareToken);
  if (shareUrl) {
    lines.push('', 'আপনার সব লেনদেন ও পেমেন্ট দেখতে ক্লিক করুন:', shareUrl);
  }
  lines.push('', 'ধন্যবাদ।', settings.owner_name, settings.shop_name);
  return lines.join('\n');
}

export function padReceiptLine(left: string, right: string, width = 32): string {
  let l = String(left);
  const r = String(right);
  if (l.length + r.length > width) {
    l = l.substring(0, Math.max(0, width - r.length - 1));
  }
  const spaces = ' '.repeat(Math.max(1, width - l.length - r.length));
  return l + spaces + r;
}
