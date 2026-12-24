import type {
  AnalyticsResponse,
  BatchAllocation,
  Customer,
  DashboardSummary,
  DateRangePreset,
  Expense,
  Invoice,
  InvoiceItem,
  InvoiceMarginRow,
  MarginItemDetail,
  MarginSummary,
  OverdueInvoice,
  Payment,
  PnLRow,
  PnLSummary,
  Product,
  ProductBatch,
  ProductWithComputed,
  RangeReportResponse,
  ReturnRecord,
  SalesTrendPoint,
  SalesTrendRange,
  SalesTrendSeries,
  Season,
  SeasonSalesTrends,
  SeasonTrendRange,
  SeedsDashboardResponse,
  SeedsProductRow,
  ShopHealthMetrics,
  ShopHealthResponse,
  ShopHealthTrendPoint,
  StatementEntry,
  StockStatus,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
  SupplierTotals,
  SupplierWithTotals,
} from '../src/shared/types.ts';
import { formatNum, todayStr, txDate } from '../src/shared/formatters.ts';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function toLocalIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function finalizeTrendSeries(
  range: SalesTrendRange | SeasonTrendRange,
  subtitle: string,
  avgLabel: string,
  points: SalesTrendPoint[]
): SalesTrendSeries {
  const labels = points.map((p) => p.label);
  const values = points.map((p) => p.value);
  const counts = points.map((p) => p.count);
  const total = round2(points.reduce((s, p) => s + p.value, 0));
  const average = points.length > 0 ? round2(total / points.length) : 0;
  let peakValue = 0;
  let peakLabel = '';
  for (const p of points) {
    if (p.value > peakValue) {
      peakValue = p.value;
      peakLabel = p.label;
    }
  }
  return { range, subtitle, avgLabel, labels, values, counts, total, average, peakLabel, peakValue, points };
}

export function computeSalesTrends(
  invoices: Invoice[],
  today = todayStr()
): Record<SalesTrendRange, SalesTrendSeries> {
  const [ty, tm, td] = today.split('-').map((n) => parseInt(n, 10));
  const nowDate = new Date(ty, (tm || 1) - 1, td || 1);

  // Pre-parse dated invoices once
  const dated = invoices
    .map((inv) => ({
      date: txDate(inv as unknown as Record<string, unknown>, 'invoice_date'),
      total: Number(inv.total || 0),
    }))
    .filter((x) => Boolean(x.date));

  // 1) Last 8 weeks (8 consecutive 7-day rolling windows ending on today)
  const weekBuckets: (SalesTrendPoint & { start: string; end: string })[] = [];
  for (let i = 7; i >= 0; i--) {
    const end = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - i * 7);
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
    const startStr = toLocalIsoDate(start);
    const endStr = toLocalIsoDate(end);
    weekBuckets.push({
      key: `${startStr}_${endStr}`,
      label: `${MONTH_NAMES[start.getMonth()]} ${start.getDate()} '${String(start.getFullYear()).slice(2)}`,
      subLabel: `${MONTH_NAMES[start.getMonth()]} ${start.getDate()} – ${MONTH_NAMES[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`,
      start: startStr,
      end: endStr,
      value: 0,
      count: 0,
    });
  }
  for (const inv of dated) {
    const bucket = weekBuckets.find((b) => inv.date >= b.start && inv.date <= b.end);
    if (bucket) {
      bucket.value = round2(bucket.value + inv.total);
      bucket.count += 1;
    }
  }
  const series8w = finalizeTrendSeries(
    '8w',
    'Weekly revenue overview · last 8 weeks',
    'Avg / week',
    weekBuckets.map(({ start: _s, end: _e, ...rest }) => rest)
  );

  // 2) Last 12 months
  const monthBuckets: SalesTrendPoint[] = [];
  const monthIdx = new Map<string, SalesTrendPoint>();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const point: SalesTrendPoint = {
      key,
      label: `${MONTH_NAMES[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`,
      subLabel: `${FULL_MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`,
      value: 0,
      count: 0,
    };
    monthBuckets.push(point);
    monthIdx.set(key, point);
  }
  for (const inv of dated) {
    const key = inv.date.slice(0, 7);
    const point = monthIdx.get(key);
    if (point) {
      point.value = round2(point.value + inv.total);
      point.count += 1;
    }
  }
  const series12m = finalizeTrendSeries(
    '12m',
    'Monthly revenue overview · last 12 months',
    'Avg / month',
    monthBuckets
  );

  // 3) Last 3 years (12 consecutive quarters covering 3 full years)
  const curQ = Math.floor(nowDate.getMonth() / 3);
  const qBuckets: SalesTrendPoint[] = [];
  const qIdx = new Map<string, SalesTrendPoint>();
  for (let i = 11; i >= 0; i--) {
    const totalQ = nowDate.getFullYear() * 4 + curQ - i;
    const y = Math.floor(totalQ / 4);
    const q = ((totalQ % 4) + 4) % 4;
    const key = `${y}-Q${q + 1}`;
    const mStart = q * 3;
    const mEnd = mStart + 2;
    const point: SalesTrendPoint = {
      key,
      label: `Q${q + 1} '${String(y).slice(2)}`,
      subLabel: `${MONTH_NAMES[mStart]}–${MONTH_NAMES[mEnd]} ${y}`,
      value: 0,
      count: 0,
    };
    qBuckets.push(point);
    qIdx.set(key, point);
  }
  for (const inv of dated) {
    const parts = inv.date.split('-');
    if (parts.length < 2) continue;
    const yr = parseInt(parts[0], 10);
    const mo = parseInt(parts[1], 10);
    if (!yr || !mo) continue;
    const q = Math.floor((mo - 1) / 3);
    const key = `${yr}-Q${q + 1}`;
    const point = qIdx.get(key);
    if (point) {
      point.value = round2(point.value + inv.total);
      point.count += 1;
    }
  }
  const series3y = finalizeTrendSeries(
    '3y',
    'Quarterly revenue overview · last 3 years',
    'Avg / quarter',
    qBuckets
  );

  // 4) Yearly (every year from earliest invoice up to current year, minimum 3 years)
  let minYear = nowDate.getFullYear() - 2;
  let maxYear = nowDate.getFullYear();
  for (const inv of dated) {
    const yr = parseInt(inv.date.slice(0, 4), 10);
    if (yr && yr > 1990 && yr < 2200) {
      if (yr < minYear) minYear = yr;
      if (yr > maxYear) maxYear = yr;
    }
  }
  const yearBuckets: SalesTrendPoint[] = [];
  const yearIdx = new Map<string, SalesTrendPoint>();
  for (let y = minYear; y <= maxYear; y++) {
    const key = String(y);
    const point: SalesTrendPoint = {
      key,
      label: key,
      subLabel: `Full Year ${y}`,
      value: 0,
      count: 0,
    };
    yearBuckets.push(point);
    yearIdx.set(key, point);
  }
  for (const inv of dated) {
    const point = yearIdx.get(inv.date.slice(0, 4));
    if (point) {
      point.value = round2(point.value + inv.total);
      point.count += 1;
    }
  }
  const seriesYearly = finalizeTrendSeries(
    'yearly',
    `Annual revenue overview · ${minYear}–${maxYear}`,
    'Avg / year',
    yearBuckets
  );

  return { '8w': series8w, '12m': series12m, '3y': series3y, yearly: seriesYearly };
}

function parseIsoDay(raw?: string | null): string | null {
  if (!raw) return null;
  const m = String(raw).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function toDateObj(iso: string): Date {
  const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
  return new Date(y, (m || 1) - 1, d || 1);
}

function fmtShortDay(iso: string, includeYear = false): string {
  const d = toDateObj(iso);
  return includeYear
    ? `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`
    : `${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
}

function fmtFullDay(iso: string): string {
  const d = toDateObj(iso);
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

export function computeSeasonSalesTrends(
  invoices: Invoice[],
  season: Season,
  today = todayStr()
): SeasonSalesTrends {
  const dated = invoices
    .map((inv) => ({
      date: txDate(inv as unknown as Record<string, unknown>, 'invoice_date'),
      total: Number(inv.total || 0),
    }))
    .filter((x) => Boolean(x.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const earliestInv = dated[0]?.date || null;
  const latestInv = dated[dated.length - 1]?.date || null;

  const startDate = parseIsoDay(season.started_at) || earliestInv || today;
  const seasonEnd = parseIsoDay(season.ended_at);
  let endDate: string;
  if (season.status === 'ended' && seasonEnd) {
    endDate = seasonEnd >= startDate ? seasonEnd : startDate;
  } else {
    endDate = startDate;
    if (today > endDate) endDate = today;
    if (latestInv && latestInv > endDate) endDate = latestInv;
  }

  const startObj = toDateObj(startDate);
  const endObj = toDateObj(endDate);
  const totalDays = Math.max(
    1,
    Math.round((endObj.getTime() - startObj.getTime()) / 86_400_000) + 1
  );
  // Guard against extreme accidental spans
  const clampedDays = Math.min(totalDays, 730);
  const effectiveEndObj = new Date(
    startObj.getFullYear(),
    startObj.getMonth(),
    startObj.getDate() + clampedDays - 1
  );
  const effectiveEndDate = toLocalIsoDate(effectiveEndObj);
  const spansYears = startDate.slice(0, 4) !== effectiveEndDate.slice(0, 4);

  const rangeText =
    startDate === effectiveEndDate
      ? `${season.name} · ${fmtFullDay(startDate)} (Day 1)`
      : `${season.name} · ${fmtFullDay(startDate)} – ${fmtFullDay(effectiveEndDate)}`;

  // 1) Daily series
  const dayBuckets: SalesTrendPoint[] = [];
  const dayIdx = new Map<string, SalesTrendPoint>();
  for (let i = 0; i < clampedDays; i++) {
    const d = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate() + i);
    const key = toLocalIsoDate(d);
    const point: SalesTrendPoint = {
      key,
      label: fmtShortDay(key, spansYears),
      subLabel: fmtFullDay(key),
      value: 0,
      count: 0,
    };
    dayBuckets.push(point);
    dayIdx.set(key, point);
  }
  for (const inv of dated) {
    const p = dayIdx.get(inv.date);
    if (p) {
      p.value = round2(p.value + inv.total);
      p.count += 1;
    }
  }
  const daysSeries = finalizeTrendSeries(
    'days',
    clampedDays === 1 ? rangeText : `${rangeText} · ${clampedDays} days`,
    'Avg / day',
    dayBuckets
  );

  // 2) Weekly series (7-day season weeks anchored on startDate)
  const weekBuckets: (SalesTrendPoint & { start: string; end: string })[] = [];
  const weekCount = Math.max(1, Math.ceil(clampedDays / 7));
  for (let w = 0; w < weekCount; w++) {
    const ws = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate() + w * 7);
    const rawWe = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 6);
    const we = rawWe.getTime() > effectiveEndObj.getTime() ? effectiveEndObj : rawWe;
    const wsStr = toLocalIsoDate(ws);
    const weStr = toLocalIsoDate(we);
    weekBuckets.push({
      key: `${wsStr}_${weStr}`,
      label: `W${w + 1} · ${fmtShortDay(wsStr, spansYears)}`,
      subLabel: `Week ${w + 1} · ${fmtFullDay(wsStr)}${wsStr === weStr ? '' : ` – ${fmtFullDay(weStr)}`}`,
      start: wsStr,
      end: weStr,
      value: 0,
      count: 0,
    });
  }
  for (const inv of dated) {
    const bucket = weekBuckets.find((b) => inv.date >= b.start && inv.date <= b.end);
    if (bucket) {
      bucket.value = round2(bucket.value + inv.total);
      bucket.count += 1;
    }
  }
  const weeksSeries = finalizeTrendSeries(
    'weeks',
    `${rangeText} · ${weekCount} ${weekCount === 1 ? 'week' : 'weeks'}`,
    'Avg / week',
    weekBuckets.map(({ start: _s, end: _e, ...rest }) => rest)
  );

  return {
    seasonId: season.id,
    seasonName: season.name,
    status: season.status,
    startDate,
    endDate: effectiveEndDate,
    dayCount: clampedDays,
    defaultView: clampedDays <= 45 ? 'days' : 'weeks',
    days: daysSeries,
    weeks: weeksSeries,
  };
}

export function round2(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

export function round4(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 10000) / 10000;
}

/* ==================== PRODUCTS & INVENTORY ==================== */

export function lineDeductBaseQty(
  line: Pick<InvoiceItem, 'dual' | 'unit' | 'pack_unit' | 'pack_size' | 'qty'>
): number {
  const qty = Number(line.qty || 0);
  if (line.dual && line.unit === line.pack_unit) {
    return qty * Number(line.pack_size || 1);
  }
  return qty;
}

export function isLowStock(product: Pick<Product, 'stock' | 'low_stock_alert'>): boolean {
  return Number(product.stock || 0) <= Number(product.low_stock_alert || 0);
}

export function isOutOfStock(product: Pick<Product, 'stock'>): boolean {
  return Number(product.stock || 0) <= 0;
}

export function getStockStatus(product: Pick<Product, 'stock' | 'low_stock_alert'>): StockStatus {
  if (isOutOfStock(product)) return 'OUT';
  if (isLowStock(product)) return 'LOW';
  return 'OK';
}

export function enrichProduct(p: Product): ProductWithComputed {
  const stock = Number(p.stock || 0);
  const cost = Number(p.cost || 0);
  const retailPerBase = p.dual ? Number(p.price_base || 0) : Number(p.price || 0);
  const costValue = round2(stock * cost);
  const retailValue = round2(stock * retailPerBase);

  if (p.dual) {
    const packSize = Number(p.pack_size || 0);
    const packs = packSize > 0 ? stock / packSize : 0;
    const packUnit = p.pack_unit || 'pack';
    const baseUnit = p.base_unit || 'unit';
    const packStr = `${formatNum(packs)} ${packUnit}${packs === 1 ? '' : 's'}`;
    const baseStr = `${formatNum(stock)} ${baseUnit}`;
    const primaryIsPack = p.primary_unit === 'pack_unit';
    const primary = primaryIsPack ? packStr : baseStr;
    const secondary = primaryIsPack ? baseStr : packStr;
    const pricePack = Number(p.price_pack || 0);
    const priceBase = Number(p.price_base || 0);
    const priceText = [
      pricePack > 0 ? `₹${pricePack}/${packUnit}` : '',
      priceBase > 0 ? `₹${priceBase}/${baseUnit}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    return {
      ...p,
      status: getStockStatus(p),
      costValue,
      retailValue,
      display: {
        primary,
        secondary,
        stockLabel: primary,
        packStr,
        baseStr,
        fullText: `${primary} (${secondary})`,
        subline: `${formatNum(packSize)} ${baseUnit} / ${packUnit}${priceText ? ` · ${priceText}` : ''}`,
        priceText,
      },
    };
  }

  const unit = p.unit || 'unit';
  const str = `${formatNum(stock)} ${unit}`;
  const priceText = `₹${Number(p.price || 0)}/${unit}`;
  return {
    ...p,
    status: getStockStatus(p),
    costValue,
    retailValue,
    display: {
      primary: str,
      secondary: '',
      stockLabel: str,
      packStr: '',
      baseStr: str,
      fullText: str,
      subline: priceText,
      priceText,
    },
  };
}

export function computeDualUnitCost(params: {
  packSize: number;
  costPack?: number;
  costBase?: number;
}): { costBase: number; costPack: number } {
  const packSize = Number(params.packSize);
  if (!Number.isFinite(packSize) || packSize <= 0) {
    throw new Error('Pack size must be greater than 0');
  }
  const hasPack = params.costPack !== undefined && Number(params.costPack) > 0;
  if (hasPack) {
    const costBase = round4(Number(params.costPack) / packSize);
    return { costBase, costPack: round2(Number(params.costPack)) };
  }
  const costBase = round4(Number(params.costBase || 0));
  return { costBase, costPack: round2(costBase * packSize) };
}

export function computeInventorySummary(products: Product[]): {
  products: ProductWithComputed[];
  totalCostValue: number;
  totalRetailValue: number;
  lowStockCount: number;
  outOfStockCount: number;
} {
  const enriched = products.map(enrichProduct);
  const totalCostValue = round2(enriched.reduce((sum, p) => sum + p.costValue, 0));
  const totalRetailValue = round2(enriched.reduce((sum, p) => sum + p.retailValue, 0));
  const lowStockCount = enriched.filter((p) => p.status !== 'OK').length;
  const outOfStockCount = enriched.filter((p) => p.status === 'OUT').length;
  return { products: enriched, totalCostValue, totalRetailValue, lowStockCount, outOfStockCount };
}

export function computeRestockNewStock(params: {
  product: Pick<Product, 'dual' | 'stock' | 'pack_size'>;
  qty: number;
  addType: 'base' | 'pack';
}): { addedBaseQty: number; newStock: number } {
  const qty = Number(params.qty || 0);
  if (qty <= 0) throw new Error('Quantity must be greater than 0');
  const packSize = params.product.dual ? Number(params.product.pack_size || 1) : 1;
  const addedBaseQty = params.product.dual && params.addType === 'pack' ? qty * packSize : qty;
  const newStock = round4(Number(params.product.stock || 0) + addedBaseQty);
  return { addedBaseQty: round4(addedBaseQty), newStock };
}

export function checkStockAvailability(
  products: Product[],
  lines: Pick<InvoiceItem, 'product_id' | 'dual' | 'unit' | 'pack_unit' | 'pack_size' | 'qty'>[]
): { ok: true } | { ok: false; productName: string; need: number; available: number; unit: string } {
  for (const line of lines) {
    if (!line.product_id) continue;
    const p = products.find((x) => x.id === line.product_id);
    if (!p) continue;
    const need = lineDeductBaseQty(line);
    const available = Number(p.stock || 0);
    if (available < need) {
      return {
        ok: false,
        productName: p.name,
        need: round4(need),
        available: round4(available),
        unit: p.dual ? p.base_unit || '' : p.unit || '',
      };
    }
  }
  return { ok: true };
}

/* ==================== CUSTOMERS ==================== */

export function computeCustomerRating(totalBought: number, totalPaid: number, due: number): number {
  const bought = Number(totalBought || 0);
  const paid = Number(totalPaid || 0);
  const outstanding = Number(due || 0);
  if (bought <= 0) return 5;
  const ratio = paid / bought;
  let score = ratio * 5;
  if (outstanding > 0) {
    const dueRatio = outstanding / bought;
    if (dueRatio > 0.5) score -= 1.5;
    else if (dueRatio > 0.25) score -= 0.8;
  }
  return Math.max(1, Math.min(5, Math.round(score * 10) / 10));
}

export function computeCustomerStatement(invoices: Invoice[], payments: Payment[]): StatementEntry[] {
  const combined = [
    ...invoices.map((i) => ({
      date: txDate(i as unknown as Record<string, unknown>, 'invoice_date'),
      type: 'Invoice' as const,
      ref: i.invoice_no,
      debit: Number(i.total || 0),
      credit: 0,
      id: i.id,
    })),
    ...payments.map((p) => ({
      date: txDate(p as unknown as Record<string, unknown>, 'payment_date'),
      type: 'Payment' as const,
      ref: p.mode,
      debit: 0,
      credit: Number(p.amount || 0),
      id: p.id,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  let running = 0;
  return combined.map((entry) => {
    running = round2(running + entry.debit - entry.credit);
    return { ...entry, balance: running };
  });
}

export function getOverdue30(
  invoices: Invoice[],
  customers: Customer[],
  referenceDateStr = todayStr()
): { total: number; list: OverdueInvoice[] } {
  const refDate = new Date(referenceDateStr + 'T00:00:00');
  let total = 0;
  const list: OverdueInvoice[] = [];

  for (const inv of invoices) {
    const due = Number(inv.due || 0);
    if (due <= 0) continue;
    const invDateStr = txDate(inv as unknown as Record<string, unknown>, 'invoice_date');
    if (!invDateStr) continue;
    const invDate = new Date(invDateStr + 'T00:00:00');
    const ageDays = Math.floor((refDate.getTime() - invDate.getTime()) / 86_400_000);
    if (ageDays >= 30) {
      const cust = customers.find((c) => c.id === inv.customer_id);
      total = round2(total + due);
      list.push({
        ...inv,
        ageDays,
        customerName: cust?.name || 'Walk-in',
        customerPhone: cust?.phone || '',
      });
    }
  }

  list.sort((a, b) => b.ageDays - a.ageDays);
  return { total, list };
}

/* ==================== INVOICES & RETURNS ==================== */

export function getSeasonInvoicePrefix(
  season: { name?: string | null; started_at?: string | null } | null | undefined,
  invoiceDate?: string | null
): string {
  const name = String(season?.name || '').trim();
  const yearInName = name.match(/\b(20\d{2})\b/);
  const fullYear = yearInName
    ? yearInName[1]
    : /^\d{4}/.test(String(season?.started_at || ''))
      ? String(season!.started_at).slice(0, 4)
      : /^\d{4}/.test(String(invoiceDate || ''))
        ? String(invoiceDate).slice(0, 4)
        : String(new Date().getFullYear());
  const yy = fullYear.slice(-2);

  let code = 'S';
  if (/amon|aman/i.test(name)) {
    code = 'A';
  } else if (/boro/i.test(name)) {
    code = 'B';
  } else {
    const firstLetter = name.match(/[a-z]/i);
    code = firstLetter ? firstLetter[0].toUpperCase() : 'S';
  }

  return `KB-${yy}-${code}-`;
}

export function computeNextInvoiceNo(
  invoices: Pick<Invoice, 'invoice_no' | 'season_id'>[],
  season?: { id?: string; name?: string | null; started_at?: string | null } | null,
  invoiceDate?: string | null
): string {
  if (season) {
    const prefix = getSeasonInvoicePrefix(season, invoiceDate);
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}(\\d+)$`, 'i');
    let max = 0;
    for (const inv of invoices) {
      const no = String(inv.invoice_no || '').trim();
      if (no.startsWith('OLD-') || no.startsWith('RET-')) continue;
      const match = no.match(re);
      if (match) {
        const n = parseInt(match[1], 10);
        if (n > max) max = n;
      }
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  let max = 0;
  for (const inv of invoices) {
    const no = String(inv.invoice_no || '');
    if (no.startsWith('OLD-') || no.startsWith('RET-')) continue;
    const match = no.match(/KB-(\d+)$/i) || no.match(/^(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > max) max = n;
    }
  }
  return `KB-${String(max + 1).padStart(4, '0')}`;
}

export function computeInvoiceTotals(
  lines: { qty: number; price: number }[],
  discount = 0,
  paid = 0
): {
  lineTotals: number[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  due: number;
} {
  const lineTotals = lines.map((l) => round2(Number(l.qty || 0) * Number(l.price || 0)));
  const subtotal = round2(lineTotals.reduce((s, t) => s + t, 0));
  const disc = Math.max(0, round2(Number(discount || 0)));
  const total = Math.max(0, round2(subtotal - disc));
  const paidAmt = Math.max(0, round2(Number(paid || 0)));
  const due = Math.max(0, round2(total - paidAmt));
  return { lineTotals, subtotal, discount: disc, total, paid: paidAmt, due };
}

export function computeReturnBaseQty(
  product: Pick<Product, 'dual' | 'pack_unit' | 'pack_size'> | undefined,
  qty: number,
  unit?: string | null
): number {
  const q = Number(qty || 0);
  if (product && product.dual && unit === product.pack_unit) {
    return round4(q * Number(product.pack_size || 1));
  }
  return round4(q);
}

/* ==================== SUPPLIERS & PURCHASES ==================== */

export function computeSupplierTotals(
  supplier: Pick<Supplier, 'id' | 'opening_balance'>,
  bills: SupplierInvoice[],
  payments: SupplierPayment[]
): SupplierTotals {
  const supBills = bills.filter((b) => b.supplier_id === supplier.id);
  const supPays = payments.filter((p) => p.supplier_id === supplier.id);
  const total_purchase = round2(supBills.reduce((s, b) => s + Number(b.total || 0), 0));
  const bill_paid = round2(supBills.reduce((s, b) => s + Number(b.paid || 0), 0));
  const extra_paid = round2(supPays.reduce((s, p) => s + Number(p.amount || 0), 0));
  const total_paid = round2(bill_paid + extra_paid);
  const opening = round2(Number(supplier.opening_balance || 0));
  const total_due = Math.max(0, round2(opening + total_purchase - total_paid));
  return { total_purchase, total_paid, total_due, bill_paid, extra_paid, opening };
}

export function computePurchaseBillTotals(subtotal: number, discount = 0, paid = 0) {
  const sub = Math.max(0, round2(Number(subtotal || 0)));
  const disc = Math.max(0, round2(Number(discount || 0)));
  const total = Math.max(0, round2(sub - disc));
  const paidAmt = Math.max(0, round2(Number(paid || 0)));
  const balance = round2(total - paidAmt);
  return { subtotal: sub, discount: disc, total, paid: paidAmt, balance };
}

export function computePurchaseLineItem(params: {
  dual: boolean;
  unit: string;
  packUnit?: string | null;
  packSize?: number | null;
  qty: number;
  rate: number;
}): { baseQty: number; costPerBase: number; total: number } {
  const qty = Math.max(0, Number(params.qty || 0));
  const rate = Math.max(0, Number(params.rate || 0));
  const packSize = params.dual ? Math.max(0.0001, Number(params.packSize || 1)) : 1;
  const isPack = Boolean(params.dual && params.packUnit && params.unit === params.packUnit);
  const baseQty = round4(isPack ? qty * packSize : qty);
  const costPerBase = round4(isPack ? rate / packSize : rate);
  const total = round2(qty * rate);
  return { baseQty, costPerBase, total };
}

export function computeItemizedPurchaseTotals(
  lines: {
    dual: boolean;
    unit: string;
    packUnit?: string | null;
    packSize?: number | null;
    qty: number;
    rate: number;
  }[],
  discount = 0,
  paid = 0
) {
  const computedLines = lines.map((l) => computePurchaseLineItem(l));
  const subtotal = round2(computedLines.reduce((s, l) => s + l.total, 0));
  const totals = computePurchaseBillTotals(subtotal, discount, paid);
  return { computedLines, ...totals };
}

/**
 * Pure FIFO cost allocator ("sell old products first").
 * Consumes oldest batches with qty_remaining > 0 first.
 * Any gap beyond recorded batches falls back to fallbackUnitCost (legacy opening stock).
 */
export function allocateFifoCost(params: {
  batches: Pick<ProductBatch, 'id' | 'received_date' | 'created_at' | 'unit_cost' | 'qty_remaining' | 'source'>[];
  qtyNeeded: number;
  fallbackUnitCost: number;
}): {
  allocations: BatchAllocation[];
  updates: { id: string; qty_remaining: number }[];
  cogsTotal: number;
  weightedCostPerBase: number;
  nextActiveUnitCost: number | null;
} {
  const needTotal = Math.max(0, round4(Number(params.qtyNeeded || 0)));
  const fallback = Math.max(0, Number(params.fallbackUnitCost || 0));
  const sorted = [...params.batches]
    .filter((b) => Number(b.qty_remaining || 0) > 0)
    .sort((a, b) => {
      const dCmp = String(a.received_date || '').localeCompare(String(b.received_date || ''));
      if (dCmp !== 0) return dCmp;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

  let remainingToTake = needTotal;
  let totalCogs = 0;
  const allocations: BatchAllocation[] = [];
  const updates: { id: string; qty_remaining: number }[] = [];
  const remainingAfter = new Map<string, number>();

  for (const b of sorted) {
    const avail = Math.max(0, Number(b.qty_remaining || 0));
    remainingAfter.set(b.id, avail);
    if (remainingToTake <= 0) continue;

    const take = round4(Math.min(avail, remainingToTake));
    if (take <= 0) continue;
    const newRem = round4(avail - take);
    const unitCost = Number(b.unit_cost || 0);

    remainingAfter.set(b.id, newRem);
    updates.push({ id: b.id, qty_remaining: newRem });
    allocations.push({
      batch_id: b.id,
      qty: take,
      unit_cost: round4(unitCost),
      source: b.source,
    });
    totalCogs += take * unitCost;
    remainingToTake = round4(remainingToTake - take);
  }

  // Legacy uncovered opening stock fallback
  if (remainingToTake > 0) {
    allocations.push({
      batch_id: null,
      qty: remainingToTake,
      unit_cost: round4(fallback),
      source: 'opening',
    });
    totalCogs += remainingToTake * fallback;
  }

  let nextActiveUnitCost: number | null = null;
  for (const b of sorted) {
    const left = remainingAfter.get(b.id) ?? 0;
    if (left > 0) {
      nextActiveUnitCost = round4(Number(b.unit_cost || 0));
      break;
    }
  }

  const cogsTotal = round2(totalCogs);
  const weightedCostPerBase = needTotal > 0 ? round4(totalCogs / needTotal) : round4(fallback);

  return { allocations, updates, cogsTotal, weightedCostPerBase, nextActiveUnitCost };
}

/* ==================== DATE RANGE HELPERS ==================== */

export function resolveDateRange(
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string,
  refToday = todayStr()
): { from: string; to: string } {
  const todayDate = new Date(refToday + 'T00:00:00');
  if (preset === 'today') return { from: refToday, to: refToday };
  if (preset === 'week') {
    const day = todayDate.getDay() || 7;
    const mon = new Date(todayDate);
    mon.setDate(todayDate.getDate() - day + 1);
    return { from: mon.toISOString().slice(0, 10), to: refToday };
  }
  if (preset === 'month') {
    const first = `${refToday.slice(0, 7)}-01`;
    return { from: first, to: refToday };
  }
  if (preset === 'year') {
    return { from: `${refToday.slice(0, 4)}-01-01`, to: refToday };
  }
  if (preset === 'custom') {
    return { from: customFrom || '0000-01-01', to: customTo || '9999-12-31' };
  }
  return { from: '0000-01-01', to: '9999-12-31' };
}

export function resolvePreviousRange(
  preset: DateRangePreset,
  from: string,
  to: string
): { from: string; to: string } | null {
  if (preset === 'all') return null;
  const f = new Date(from + 'T00:00:00');
  const t = new Date(to + 'T00:00:00');
  if (preset === 'today') {
    f.setDate(f.getDate() - 1);
    t.setDate(t.getDate() - 1);
  } else if (preset === 'week') {
    f.setDate(f.getDate() - 7);
    t.setDate(t.getDate() - 7);
  } else if (preset === 'month' || preset === 'custom') {
    const days = Math.max(0, Math.round((t.getTime() - f.getTime()) / 86_400_000));
    t.setTime(f.getTime() - 86_400_000);
    f.setTime(t.getTime() - days * 86_400_000);
  } else if (preset === 'year') {
    f.setFullYear(f.getFullYear() - 1);
    t.setFullYear(t.getFullYear() - 1);
  }
  return { from: f.toISOString().slice(0, 10), to: t.toISOString().slice(0, 10) };
}

/* ==================== DASHBOARD ==================== */

export function computeDashboardSummary(data: {
  customers: Customer[];
  products: Product[];
  invoices: Invoice[];
  suppliers: Supplier[];
  supplierInvoices: SupplierInvoice[];
  supplierPayments: SupplierPayment[];
  season?: Season | null;
  today?: string;
}): DashboardSummary {
  const today = data.today || todayStr();
  const totalSales = round2(data.invoices.reduce((s, i) => s + Number(i.total || 0), 0));
  const todayInvoices = data.invoices.filter(
    (i) => txDate(i as unknown as Record<string, unknown>, 'invoice_date') === today
  );
  const todaySales = round2(todayInvoices.reduce((s, i) => s + Number(i.total || 0), 0));
  const customersDueList = data.customers
    .filter((c) => Number(c.due || 0) > 0)
    .sort((a, b) => Number(b.due) - Number(a.due));
  const customerDue = round2(data.customers.reduce((s, c) => s + Number(c.due || 0), 0));
  const overdue = getOverdue30(data.invoices, data.customers, today);

  const enrichedSuppliers: SupplierWithTotals[] = data.suppliers.map((sup) => ({
    ...sup,
    totals: computeSupplierTotals(sup, data.supplierInvoices, data.supplierPayments),
  }));
  const suppliersDueList = enrichedSuppliers
    .filter((s) => s.totals.total_due > 0)
    .sort((a, b) => b.totals.total_due - a.totals.total_due);
  const supplierDue = round2(enrichedSuppliers.reduce((s, sup) => s + sup.totals.total_due, 0));

  const enrichedProducts = data.products.map(enrichProduct);
  const lowStockProducts = enrichedProducts.filter((p) => p.status !== 'OK');
  const outOfStockCount = enrichedProducts.filter((p) => p.status === 'OUT').length;

  const trends = computeSalesTrends(data.invoices, today);
  const seasonTrends = data.season
    ? computeSeasonSalesTrends(data.invoices, data.season, today)
    : null;
  const monthlyLabels = trends['12m'].labels;
  const monthlyValues = trends['12m'].values;

  return {
    totalSales,
    invoiceCount: data.invoices.length,
    todaySales,
    customerDue,
    customersWithDue: customersDueList.length,
    overdueTotal: overdue.total,
    overdueList: overdue.list,
    supplierDue,
    suppliersWithDue: suppliersDueList.length,
    supplierCount: data.suppliers.length,
    customerCount: data.customers.length,
    productCount: data.products.length,
    lowStockCount: lowStockProducts.length,
    outOfStockCount,
    lowStockProducts,
    monthlyLabels,
    monthlyValues,
    trends,
    seasonTrends,
    todayInvoices,
    customersDueList,
    suppliersDueList,
  };
}

/* ==================== ANALYTICS ==================== */

export function computeAnalyticsData(
  invoices: Invoice[],
  supplierInvoices: SupplierInvoice[],
  todayOverride?: string
): AnalyticsResponse {
  const dailyMap: Record<string, { date: string; sales: number; purchase: number }> = {};
  for (const inv of invoices) {
    const d = txDate(inv as unknown as Record<string, unknown>, 'invoice_date');
    if (!d) continue;
    if (!dailyMap[d]) dailyMap[d] = { date: d, sales: 0, purchase: 0 };
    dailyMap[d].sales = round2(dailyMap[d].sales + Number(inv.total || 0));
  }
  for (const bill of supplierInvoices) {
    const d = txDate(bill as unknown as Record<string, unknown>, 'bill_date');
    if (!d) continue;
    if (!dailyMap[d]) dailyMap[d] = { date: d, sales: 0, purchase: 0 };
    dailyMap[d].purchase = round2(dailyMap[d].purchase + Number(bill.total || 0));
  }

  const daily = Object.values(dailyMap)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-30);

  const monthMap: Record<string, { month: string; sales: number; purchase: number }> = {};
  for (const row of daily) {
    const key = row.date.slice(0, 7);
    if (!monthMap[key]) monthMap[key] = { month: key, sales: 0, purchase: 0 };
    monthMap[key].sales = round2(monthMap[key].sales + row.sales);
    monthMap[key].purchase = round2(monthMap[key].purchase + row.purchase);
  }
  const monthly = Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month));

  // Rolling 30-day zero-filled series for continuous area/bar charts
  const baseDateStr = todayOverride || todayStr();
  const baseDate = new Date(`${baseDateStr}T00:00:00`);
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dailyWindow: { date: string; label: string; sales: number; purchase: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(baseDate);
    d.setDate(baseDate.getDate() - i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const label = `${d.getDate()} ${monthNames[d.getMonth()]}`;
    const entry = dailyMap[iso];
    dailyWindow.push({
      date: iso,
      label,
      sales: entry ? entry.sales : 0,
      purchase: entry ? entry.purchase : 0,
    });
  }

  // Full 12 calendar months aggregated from all invoices & supplier bills
  const fullMonthMap: Record<string, { sales: number; purchase: number }> = {};
  for (const row of Object.values(dailyMap)) {
    const key = row.date.slice(0, 7);
    if (!fullMonthMap[key]) fullMonthMap[key] = { sales: 0, purchase: 0 };
    fullMonthMap[key].sales = round2(fullMonthMap[key].sales + row.sales);
    fullMonthMap[key].purchase = round2(fullMonthMap[key].purchase + row.purchase);
  }
  const monthly12: { month: string; label: string; sales: number; purchase: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = `${monthNames[d.getMonth()]} '${String(d.getFullYear()).slice(-2)}`;
    const entry = fullMonthMap[key];
    monthly12.push({
      month: key,
      label,
      sales: entry ? entry.sales : 0,
      purchase: entry ? entry.purchase : 0,
    });
  }

  const paidTotal = round2(invoices.reduce((s, i) => s + Number(i.paid || 0), 0));
  const dueTotal = round2(invoices.reduce((s, i) => s + Number(i.due || 0), 0));
  const totalSales = round2(invoices.reduce((s, i) => s + Number(i.total || 0), 0));
  const totalPurchase = round2(supplierInvoices.reduce((s, b) => s + Number(b.total || 0), 0));
  const invoiceCount = invoices.length;
  const purchaseCount = supplierInvoices.length;
  const collectionRate = totalSales > 0 ? round2((paidTotal / totalSales) * 100) : 0;
  const avgInvoiceValue = invoiceCount > 0 ? round2(totalSales / invoiceCount) : 0;
  const netCashflow = round2(totalSales - totalPurchase);

  let bestDay: { date: string; label: string; sales: number } | null = null;
  for (const row of Object.values(dailyMap)) {
    if (row.sales > 0 && (!bestDay || row.sales > bestDay.sales)) {
      const dt = new Date(`${row.date}T00:00:00`);
      const label = Number.isNaN(dt.getTime())
        ? row.date
        : `${dt.getDate()} ${monthNames[dt.getMonth()]} ${dt.getFullYear()}`;
      bestDay = { date: row.date, label, sales: row.sales };
    }
  }

  let bestMonth: { month: string; label: string; sales: number } | null = null;
  for (const row of monthly12) {
    if (row.sales > 0 && (!bestMonth || row.sales > bestMonth.sales)) {
      bestMonth = { month: row.month, label: row.label, sales: row.sales };
    }
  }

  return {
    daily,
    monthly,
    paidTotal,
    dueTotal,
    totalSales,
    totalPurchase,
    invoiceCount,
    purchaseCount,
    collectionRate,
    avgInvoiceValue,
    netCashflow,
    dailyWindow,
    monthly12,
    bestDay,
    bestMonth,
  };
}

/* ==================== PROFIT & LOSS ==================== */

export function computePnL(
  invoices: Invoice[],
  invoiceItems: InvoiceItem[],
  products: Product[],
  from: string,
  to: string
): PnLSummary {
  const filteredInvoices = invoices.filter((i) => {
    const d = txDate(i as unknown as Record<string, unknown>, 'invoice_date');
    return d >= from && d <= to;
  });
  const invIds = new Set(filteredInvoices.map((i) => i.id));
  const prodMap = new Map(products.map((p) => [p.id, p]));
  const perProduct: Record<string, PnLRow> = {};

  let totalRevenue = 0;
  let totalCost = 0;

  for (const it of invoiceItems) {
    if (!it.invoice_id || !invIds.has(it.invoice_id)) continue;
    const p = it.product_id ? prodMap.get(it.product_id) : undefined;
    const costPerBase = p ? Number(p.cost || 0) : 0;
    const baseQty = lineDeductBaseQty(it);
    const hasRecordedCogs = it.cogs_total !== null && it.cogs_total !== undefined && Number.isFinite(Number(it.cogs_total));
    const cost = hasRecordedCogs ? Number(it.cogs_total) : baseQty * costPerBase;
    const rev = Number(it.total || 0);
    const key = it.product_id || it.product_name;

    if (!perProduct[key]) {
      perProduct[key] = {
        key,
        name: it.product_name,
        qty: 0,
        unit: p ? (p.dual ? p.base_unit || '' : p.unit || '') : it.unit || '',
        revenue: 0,
        cost: 0,
        profit: 0,
        margin: 0,
      };
    }

    perProduct[key].qty = round4(perProduct[key].qty + baseQty);
    perProduct[key].revenue = round2(perProduct[key].revenue + rev);
    perProduct[key].cost = round2(perProduct[key].cost + cost);
    totalRevenue += rev;
    totalCost += cost;
  }

  const rows = Object.values(perProduct)
    .map((r) => {
      const profit = round2(r.revenue - r.cost);
      const margin = r.revenue > 0 ? round2((profit / r.revenue) * 100) : 0;
      return { ...r, profit, margin };
    })
    .sort((a, b) => b.profit - a.profit);

  const roundedRev = round2(totalRevenue);
  const roundedCost = round2(totalCost);
  const profit = round2(roundedRev - roundedCost);
  const margin = roundedRev > 0 ? round2((profit / roundedRev) * 100) : 0;

  return {
    from,
    to,
    totalRevenue: roundedRev,
    totalCost: roundedCost,
    profit,
    margin,
    invoiceCount: filteredInvoices.length,
    rows,
  };
}

/* ==================== MARGIN (PER INVOICE) ==================== */

export function computeInvoiceMargin(
  inv: Invoice,
  allItems: InvoiceItem[],
  products: Product[]
): Omit<InvoiceMarginRow, 'customerName'> {
  const items = allItems.filter((it) => it.invoice_id === inv.id);
  const prodMap = new Map(products.map((p) => [p.id, p]));
  let subtotal = 0;
  let totalCost = 0;

  const tempItems: MarginItemDetail[] = items.map((it) => {
    const p = it.product_id ? prodMap.get(it.product_id) : undefined;
    const costPerBase = p ? Number(p.cost || 0) : 0;
    const baseQty = lineDeductBaseQty(it);
    const hasRecordedCogs = it.cogs_total !== null && it.cogs_total !== undefined && Number.isFinite(Number(it.cogs_total));
    const cost = hasRecordedCogs ? Number(it.cogs_total) : baseQty * costPerBase;
    const effectiveCostPerBase =
      hasRecordedCogs && baseQty > 0 ? round4(cost / baseQty) : costPerBase;
    const rev = Number(it.total || 0);
    subtotal += rev;
    totalCost += cost;
    return {
      item: it,
      productExists: Boolean(p),
      costPerBase: effectiveCostPerBase,
      baseQty: round4(baseQty),
      revenue: round2(rev),
      netRevenue: 0,
      cost: round2(cost),
      profit: 0,
      margin: 0,
      unit: p ? (p.dual ? p.base_unit || '' : p.unit || '') : it.unit || '',
    };
  });

  const invoiceTotal = Number(inv.total || 0);
  const factor = subtotal > 0 ? invoiceTotal / subtotal : 1;

  const details = tempItems.map((d) => {
    const netRevenue = round2(d.revenue * factor);
    const profit = round2(netRevenue - d.cost);
    const margin = netRevenue > 0 ? round2((profit / netRevenue) * 100) : 0;
    return { ...d, netRevenue, profit, margin };
  });

  const roundedCost = round2(totalCost);
  const profit = round2(invoiceTotal - roundedCost);
  const margin = invoiceTotal > 0 ? round2((profit / invoiceTotal) * 100) : 0;

  return {
    invoice: inv,
    revenue: round2(invoiceTotal),
    subtotal: round2(subtotal),
    totalCost: roundedCost,
    profit,
    margin,
    itemCount: details.length,
    items: details,
  };
}

export function computeMarginReport(params: {
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  products: Product[];
  customers: Customer[];
  from: string;
  to: string;
  sortBy?: 'date-desc' | 'date' | 'margin-desc' | 'margin' | 'profit-desc' | 'revenue-desc';
}): MarginSummary {
  const custMap = new Map(params.customers.map((c) => [c.id, c]));
  const filtered = params.invoices.filter((inv) => {
    const no = inv.invoice_no || '';
    if (no.startsWith('OLD-') || no.startsWith('RET-')) return false;
    const d = txDate(inv as unknown as Record<string, unknown>, 'invoice_date');
    return d >= params.from && d <= params.to;
  });

  const rows: InvoiceMarginRow[] = filtered.map((inv) => ({
    ...computeInvoiceMargin(inv, params.invoiceItems, params.products),
    customerName: (inv.customer_id && custMap.get(inv.customer_id)?.name) || 'Walk-in',
  }));

  const sortBy = params.sortBy || 'date-desc';
  if (sortBy === 'date-desc') {
    rows.sort((a, b) =>
      txDate(b.invoice as unknown as Record<string, unknown>, 'invoice_date').localeCompare(
        txDate(a.invoice as unknown as Record<string, unknown>, 'invoice_date')
      )
    );
  } else if (sortBy === 'date') {
    rows.sort((a, b) =>
      txDate(a.invoice as unknown as Record<string, unknown>, 'invoice_date').localeCompare(
        txDate(b.invoice as unknown as Record<string, unknown>, 'invoice_date')
      )
    );
  } else if (sortBy === 'margin-desc') rows.sort((a, b) => b.margin - a.margin);
  else if (sortBy === 'margin') rows.sort((a, b) => a.margin - b.margin);
  else if (sortBy === 'profit-desc') rows.sort((a, b) => b.profit - a.profit);
  else if (sortBy === 'revenue-desc') rows.sort((a, b) => b.revenue - a.revenue);

  const totalRevenue = round2(rows.reduce((s, r) => s + r.revenue, 0));
  const totalCost = round2(rows.reduce((s, r) => s + r.totalCost, 0));
  const totalProfit = round2(rows.reduce((s, r) => s + r.profit, 0));
  const avgMargin = totalRevenue > 0 ? round2((totalProfit / totalRevenue) * 100) : 0;

  return {
    from: params.from,
    to: params.to,
    totalRevenue,
    totalCost,
    totalProfit,
    avgMargin,
    invoiceCount: rows.length,
    rows,
  };
}

/* ==================== SHOP HEALTH ==================== */

export function computeShopHealthMetrics(
  data: {
    customers: Customer[];
    products: Product[];
    invoices: Invoice[];
    returns: ReturnRecord[];
    suppliers: Supplier[];
    supplierInvoices: SupplierInvoice[];
    supplierPayments: SupplierPayment[];
    expenses: Expense[];
  },
  from: string,
  to: string,
  includeSupplierDue: boolean
): ShopHealthMetrics {
  const invs = data.invoices.filter((i) => {
    const d = txDate(i as unknown as Record<string, unknown>, 'invoice_date');
    return d >= from && d <= to;
  });
  const grossSales = round2(invs.reduce((s, i) => s + Number(i.total || 0), 0));

  const rets = data.returns.filter((r) => {
    const d = txDate(r as unknown as Record<string, unknown>, 'return_date');
    return d >= from && d <= to;
  });
  const totalReturns = round2(rets.reduce((s, r) => s + Number(r.amount || 0), 0));
  const netSales = round2(grossSales - totalReturns);

  const bills = data.supplierInvoices.filter((b) => {
    const d = txDate(b as unknown as Record<string, unknown>, 'bill_date');
    return d >= from && d <= to;
  });
  const totalPurchases = round2(bills.reduce((s, b) => s + Number(b.total || 0), 0));

  const exps = data.expenses.filter((e) => {
    const d = txDate(e as unknown as Record<string, unknown>, 'expense_date');
    return d >= from && d <= to;
  });
  const totalExpenses = round2(exps.reduce((s, e) => s + Number(e.amount || 0), 0));

  const customerDue = round2(data.customers.reduce((s, c) => s + Number(c.due || 0), 0));
  const supplierDue = round2(
    data.suppliers.reduce(
      (s, sup) => s + computeSupplierTotals(sup, data.supplierInvoices, data.supplierPayments).total_due,
      0
    )
  );
  const stockValue = round2(
    data.products.reduce((s, p) => {
      const retail = p.dual ? Number(p.price_base || 0) : Number(p.price || 0);
      return s + Number(p.stock || 0) * retail;
    }, 0)
  );

  let profit = netSales - totalPurchases + stockValue - totalExpenses;
  if (includeSupplierDue) profit -= supplierDue;
  profit = round2(profit);
  const margin = netSales > 0 ? round2((profit / netSales) * 100) : 0;

  return {
    grossSales,
    totalReturns,
    netSales,
    totalPurchases,
    customerDue,
    supplierDue,
    stockValue,
    totalExpenses,
    profit,
    margin,
    invoiceCount: invs.length,
  };
}

export function computeShopHealth(
  data: {
    customers: Customer[];
    products: Product[];
    invoices: Invoice[];
    returns: ReturnRecord[];
    suppliers: Supplier[];
    supplierInvoices: SupplierInvoice[];
    supplierPayments: SupplierPayment[];
    expenses: Expense[];
  },
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string,
  includeSupplierDue = true
): ShopHealthResponse {
  const { from, to } = resolveDateRange(preset, customFrom, customTo);
  const prevRange = resolvePreviousRange(preset, from, to);

  const current = computeShopHealthMetrics(data, from, to, includeSupplierDue);
  const previous = prevRange
    ? computeShopHealthMetrics(data, prevRange.from, prevRange.to, includeSupplierDue)
    : null;

  const monthMap: Record<string, { sales: number; purchases: number; expenses: number }> = {};
  const bump = (k: string) => {
    if (!monthMap[k]) monthMap[k] = { sales: 0, purchases: 0, expenses: 0 };
    return monthMap[k];
  };

  for (const inv of data.invoices) {
    const d = txDate(inv as unknown as Record<string, unknown>, 'invoice_date');
    if (d >= from && d <= to) bump(d.slice(0, 7)).sales += Number(inv.total || 0);
  }
  for (const ret of data.returns) {
    const d = txDate(ret as unknown as Record<string, unknown>, 'return_date');
    if (d >= from && d <= to) bump(d.slice(0, 7)).sales -= Number(ret.amount || 0);
  }
  for (const bill of data.supplierInvoices) {
    const d = txDate(bill as unknown as Record<string, unknown>, 'bill_date');
    if (d >= from && d <= to) bump(d.slice(0, 7)).purchases += Number(bill.total || 0);
  }
  for (const exp of data.expenses) {
    const d = txDate(exp as unknown as Record<string, unknown>, 'expense_date');
    if (d >= from && d <= to) bump(d.slice(0, 7)).expenses += Number(exp.amount || 0);
  }

  const trend: ShopHealthTrendPoint[] = Object.keys(monthMap)
    .sort()
    .map((month) => {
      const m = monthMap[month];
      return {
        month,
        sales: round2(m.sales),
        purchases: round2(m.purchases),
        expenses: round2(m.expenses),
        profit: round2(m.sales - m.purchases - m.expenses),
      };
    });

  return { from, to, preset, includeSupplierDue, current, previous, trend };
}

/* ==================== SEEDS DASHBOARD ==================== */

export function computeSeedsDashboard(
  products: Product[],
  invoices: Invoice[],
  invoiceItems: InvoiceItem[]
): SeedsDashboardResponse {
  const seedProducts = products.filter((p) => p.category === 'Seed');
  const seedIds = new Set(seedProducts.map((p) => p.id));
  const validInvoiceIds = new Set(invoices.map((inv) => inv.id));

  let totalStockCost = 0;
  let totalStockRetail = 0;
  let totalStockQty = 0;

  for (const p of seedProducts) {
    const stock = Number(p.stock || 0);
    const cost = Number(p.cost || 0);
    const retail = p.dual ? Number(p.price_base || 0) : Number(p.price || 0);
    totalStockCost += stock * cost;
    totalStockRetail += stock * retail;
    totalStockQty += stock;
  }

  const validSeedItems = invoiceItems.filter(
    (item) =>
      item.product_id !== null &&
      seedIds.has(item.product_id) &&
      item.invoice_id !== undefined &&
      validInvoiceIds.has(item.invoice_id)
  );

  let totalRevenue = 0;
  let totalCost = 0;

  const rows: SeedsProductRow[] = seedProducts.map((p) => {
    const pItems = validSeedItems.filter((it) => it.product_id === p.id);
    let soldQty = 0;
    let pRev = 0;
    let pCost = 0;
    for (const it of pItems) {
      const baseQty = lineDeductBaseQty(it);
      soldQty += baseQty;
      pRev += Number(it.total || 0);
      const hasRecordedCogs = it.cogs_total !== null && it.cogs_total !== undefined && Number.isFinite(Number(it.cogs_total));
      pCost += hasRecordedCogs ? Number(it.cogs_total) : baseQty * Number(p.cost || 0);
    }
    totalRevenue += pRev;
    totalCost += pCost;
    return {
      product: enrichProduct(p),
      soldQty: round4(soldQty),
      unit: p.dual ? p.base_unit || '' : p.unit || '',
      revenue: round2(pRev),
      cost: round2(pCost),
      profit: round2(pRev - pCost),
    };
  });

  return {
    totalStockCost: round2(totalStockCost),
    totalStockRetail: round2(totalStockRetail),
    totalStockQty: round4(totalStockQty),
    totalRevenue: round2(totalRevenue),
    totalCost: round2(totalCost),
    totalProfit: round2(totalRevenue - totalCost),
    soldItemsCount: validSeedItems.length,
    rows,
  };
}

/* ==================== REPORTS ==================== */

export function computeRangeReport(
  data: {
    customers: Customer[];
    invoices: Invoice[];
    payments: Payment[];
    suppliers: Supplier[];
    supplierInvoices: SupplierInvoice[];
  },
  from: string,
  to: string
): RangeReportResponse {
  const custMap = new Map(data.customers.map((c) => [c.id, c]));
  const supMap = new Map(data.suppliers.map((s) => [s.id, s]));

  const invoices = data.invoices
    .filter((i) => {
      const d = txDate(i as unknown as Record<string, unknown>, 'invoice_date');
      return d >= from && d <= to;
    })
    .sort((a, b) =>
      txDate(b as unknown as Record<string, unknown>, 'invoice_date').localeCompare(
        txDate(a as unknown as Record<string, unknown>, 'invoice_date')
      )
    )
    .map((i) => ({
      ...i,
      customerName: (i.customer_id && custMap.get(i.customer_id)?.name) || 'Walk-in',
    }));

  const payments = data.payments
    .filter((p) => {
      const d = txDate(p as unknown as Record<string, unknown>, 'payment_date');
      return d >= from && d <= to;
    })
    .map((p) => ({
      ...p,
      customerName: custMap.get(p.customer_id)?.name || '-',
    }));

  const purchases = data.supplierInvoices
    .filter((b) => {
      const d = txDate(b as unknown as Record<string, unknown>, 'bill_date');
      return d >= from && d <= to;
    })
    .map((b) => ({
      ...b,
      supplierName: supMap.get(b.supplier_id)?.name || '-',
      balance: round2(Number(b.total || 0) - Number(b.paid || 0)),
    }));

  const totalSales = round2(invoices.reduce((s, i) => s + Number(i.total || 0), 0));
  const paymentsOnlyTotal = round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const totalPaid = round2(
    paymentsOnlyTotal + invoices.reduce((s, i) => s + Number(i.paid || 0), 0)
  );
  const totalDue = round2(invoices.reduce((s, i) => s + Number(i.due || 0), 0));
  const totalPurchases = round2(purchases.reduce((s, b) => s + Number(b.total || 0), 0));

  return {
    from,
    to,
    totalSales,
    totalPaid,
    totalDue,
    totalPurchases,
    paymentsOnlyTotal,
    invoices,
    payments,
    purchases,
  };
}

/* ==================== EXPENSES ==================== */

export function computeExpensesSummary(
  expenses: Expense[],
  from: string,
  to: string
): { expenses: Expense[]; total: number } {
  const filtered = expenses.filter((e) => {
    const d = txDate(e as unknown as Record<string, unknown>, 'expense_date');
    return d >= from && d <= to;
  });
  const total = round2(filtered.reduce((s, e) => s + Number(e.amount || 0), 0));
  return { expenses: filtered, total };
}

/* ==================== SAFE CALCULATOR EVALUATOR ==================== */

/** Safe recursive-descent arithmetic evaluator (supports +, -, *, /, parentheses, decimals). No eval/Function. */
export function evaluateCalculatorExpression(expr: string): number {
  const cleaned = String(expr || '').replace(/\s+/g, '');
  if (!cleaned || !/^[0-9+\-*/().]+$/.test(cleaned)) {
    throw new Error('Invalid characters in expression');
  }
  if (cleaned.length > 100) {
    throw new Error('Expression too long');
  }

  let pos = 0;

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/')) {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  }

  function parseFactor(): number {
    if (cleaned[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (cleaned[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (cleaned[pos] === '(') {
      pos++;
      const value = parseExpression();
      if (cleaned[pos] !== ')') throw new Error('Unmatched parenthesis');
      pos++;
      return value;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) {
      pos++;
    }
    if (start === pos) throw new Error('Expected number');
    const numStr = cleaned.slice(start, pos);
    const num = Number(numStr);
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return num;
  }

  const result = parseExpression();
  if (pos !== cleaned.length) throw new Error('Unexpected trailing input');
  if (!Number.isFinite(result)) throw new Error('Result is not finite');
  return Math.round(result * 1_000_000) / 1_000_000;
}
