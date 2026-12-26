import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import schemaSql from '../../supabase/schema.sql?raw';
import seasonsMigrationSql from '../../supabase/seasons_migration.sql?raw';
import {
  countSeasonRecords,
  fetchSeasonsSafe,
  reassignSingleRecordSeason,
  recalcSeasonsByDateRange,
  renumberSeasonInvoices,
  resolveSeasonIdForTx,
  SEASON_TX_TABLES,
  type SeasonTxTable,
  updateInvoiceNumber,
} from '../../server/seasonsDb.ts';
import { filterBySeason } from '../shared/seasons.ts';
import {
  allocateFifoCost,
  computeAnalyticsData,
  computeCustomerStatement,
  computeDashboardSummary,
  computeDualUnitCost,
  computeExpensesSummary,
  computeInventorySummary,
  computeInvoiceTotals,
  computeItemizedPurchaseTotals,
  computeMarginReport,
  computeNextInvoiceNo,
  computePnL,
  computePurchaseBillTotals,
  computeRangeReport,
  computeRestockNewStock,
  computeReturnBaseQty,
  computeSeedsDashboard,
  computeShopHealth,
  computeSupplierTotals,
  checkStockAvailability,
  enrichProduct,
  evaluateCalculatorExpression,
  lineDeductBaseQty,
  round2,
  round4,
} from '../../server/calculations.ts';
import {
  createInvoiceSchema,
  customerSchema,
  expenseSchema,
  loginSchema,
  oldDueSchema,
  paymentSchema,
  productSchema,
  restockSchema,
  returnSchema,
  seasonSchema,
  settingsSchema,
  supplierInvoiceSchema,
  supplierPaymentSchema,
  supplierSchema,
} from '../../server/validation.ts';
import {
  DEFAULT_SETTINGS,
  SESSION_LOGIN_AT_KEY,
  SESSION_MAX_AGE_MS,
} from '../shared/constants.ts';
import { isFutureDate, todayStr } from '../shared/formatters.ts';
import type {
  BatchAllocation,
  Customer,
  DateRangePreset,
  Expense,
  Invoice,
  InvoiceItem,
  Payment,
  Product,
  ProductBatch,
  ReturnRecord,
  ShopSettings,
  Supplier,
  SupplierInvoice,
  SupplierInvoiceItem,
  SupplierPayment,
} from '../shared/types.ts';

function cleanEnvValue(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

const SUPABASE_URL = cleanEnvValue(import.meta.env.VITE_SUPABASE_URL);
const SUPABASE_ANON_KEY = cleanEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY);

export class DirectApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function isBrowserSupabaseConfigured(): boolean {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
  if (SUPABASE_URL.toLowerCase() === 'placeholder' || SUPABASE_ANON_KEY.toLowerCase() === 'placeholder') {
    return false;
  }
  try {
    const parsed = new URL(SUPABASE_URL);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function shouldUseDirectSupabase(): boolean {
  if (import.meta.env.VITE_STATIC_BUILD === 'true') return true;
  return isBrowserSupabaseConfigured();
}

let cachedClient: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  if (!isBrowserSupabaseConfigured()) {
    throw new DirectApiError(
      'Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your GitHub Actions secrets and rebuild.',
      503,
      'SUPABASE_NOT_CONFIGURED'
    );
  }
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedClient;
}

const PERMISSIONS_FIX_SQL = `grant usage on schema public to anon, authenticated;
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'settings', 'customers', 'products', 'invoices', 'invoice_items',
    'payments', 'suppliers', 'supplier_invoices', 'supplier_invoice_items',
    'product_batches', 'supplier_payments', 'returns', 'expenses'
  ] loop
    execute format('revoke all on table public.%I from anon;', tbl);
    execute format('grant select, insert, update, delete on table public.%I to authenticated;', tbl);
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists "authenticated_all_%s" on public.%I;', tbl, tbl);
    execute format(
      'create policy "authenticated_all_%s" on public.%I for all to authenticated using (true) with check (true);',
      tbl, tbl
    );
  end loop;
end;
$$;
alter table public.products alter column price_base type numeric(14,4);
alter table public.products alter column price type numeric(14,4);
alter table public.invoice_items alter column price type numeric(14,4);
alter table public.invoice_items alter column price_base type numeric(14,4);
alter table public.invoice_items alter column price_pack type numeric(14,4);
alter table public.supplier_invoices add column if not exists bill_mode text not null default 'amount';
alter table public.invoice_items add column if not exists cost_basis numeric(14,4);
alter table public.invoice_items add column if not exists cogs_total numeric(14,2);
alter table public.invoice_items add column if not exists batch_allocations jsonb not null default '[]'::jsonb;
alter table public.customers add column if not exists farmer_id text default '';
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.get_shared_customer_data(text) to anon, authenticated;`;

const RESTORE_SETTINGS_COLUMNS = [
  'shop_name',
  'owner_name',
  'address',
  'license',
  'upi',
  'phone',
  'email',
  'logo',
] as const;

const RESTORE_TABLE_COLUMNS: Array<{ table: string; columns: readonly string[] }> = [
  {
    table: 'seasons',
    columns: ['id', 'name', 'status', 'started_at', 'ended_at', 'notes', 'created_at'],
  },
  {
    table: 'customers',
    columns: [
      'id', 'name', 'phone', 'address', 'farmer_id', 'joined_date', 'tx_time',
      'share_token', 'total_bought', 'total_paid', 'due', 'rating', 'created_at',
    ],
  },
  {
    table: 'products',
    columns: [
      'id', 'name', 'category', 'dual', 'unit', 'price', 'base_unit', 'pack_unit',
      'pack_size', 'price_base', 'price_pack', 'cost', 'stock', 'low_stock_alert',
      'primary_unit', 'created_at',
    ],
  },
  {
    table: 'invoices',
    columns: [
      'id', 'invoice_no', 'customer_id', 'season_id', 'subtotal', 'discount', 'total',
      'paid', 'due', 'notes', 'invoice_date', 'tx_time', 'created_at',
    ],
  },
  {
    table: 'invoice_items',
    columns: [
      'id', 'invoice_id', 'product_id', 'product_name', 'dual', 'base_unit',
      'pack_unit', 'pack_size', 'price_base', 'price_pack', 'unit', 'qty',
      'price', 'total', 'cost_basis', 'cogs_total', 'batch_allocations', 'created_at',
    ],
  },
  {
    table: 'payments',
    columns: [
      'id', 'customer_id', 'season_id', 'amount', 'mode', 'notes', 'payment_date', 'tx_time', 'created_at',
    ],
  },
  {
    table: 'suppliers',
    columns: [
      'id', 'name', 'shop_name', 'phone', 'email', 'address', 'gst', 'category',
      'notes', 'opening_balance', 'joined_date', 'tx_time', 'created_at',
    ],
  },
  {
    table: 'supplier_invoices',
    columns: [
      'id', 'supplier_id', 'season_id', 'bill_no', 'bill_date', 'tx_time', 'bill_mode',
      'subtotal', 'discount', 'total', 'paid', 'notes', 'created_at',
    ],
  },
  {
    table: 'supplier_invoice_items',
    columns: [
      'id', 'supplier_invoice_id', 'product_id', 'product_name', 'dual', 'unit',
      'base_unit', 'pack_unit', 'pack_size', 'qty', 'base_qty', 'rate',
      'cost_per_base', 'total', 'update_product_cost', 'created_at',
    ],
  },
  {
    table: 'product_batches',
    columns: [
      'id', 'product_id', 'supplier_invoice_id', 'supplier_invoice_item_id',
      'source', 'received_date', 'unit_cost', 'qty_received', 'qty_remaining',
      'notes', 'created_at',
    ],
  },
  {
    table: 'supplier_payments',
    columns: [
      'id', 'supplier_id', 'season_id', 'amount', 'mode', 'notes', 'payment_date', 'tx_time', 'created_at',
    ],
  },
  {
    table: 'returns',
    columns: [
      'id', 'invoice_id', 'customer_id', 'season_id', 'product_id', 'product_name', 'unit',
      'qty', 'base_qty', 'amount', 'reason', 'return_date', 'tx_time', 'created_at',
    ],
  },
  {
    table: 'expenses',
    columns: ['id', 'season_id', 'category', 'amount', 'notes', 'expense_date', 'tx_time', 'created_at'],
  },
];

function sanitizeRow(
  row: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  dropped?: Set<string>
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (allowed.has(key)) {
      if (value !== undefined) clean[key] = value;
    } else if (dropped) {
      dropped.add(key);
    }
  }
  return clean;
}

function zodErrorMsg(err: { issues: { message: string }[] }): string {
  return err.issues.map((i) => i.message).join(', ');
}

function isMissingRelationOrColumn(message: string): boolean {
  return /relation .* does not exist|column .* does not exist|Could not find the .* (column|table)/i.test(
    message
  );
}

function mapSupabaseError(err: unknown): DirectApiError {
  if (err instanceof DirectApiError) return err;
  const message = err instanceof Error ? err.message : 'Unexpected error';
  if (/permission denied for table|permission denied for schema/i.test(message)) {
    return new DirectApiError(
      `${message}. Run the updated supabase/schema.sql (or the GRANT fix SQL) in your Supabase SQL Editor.`,
      403,
      'SUPABASE_PERMISSION_DENIED'
    );
  }
  return new DirectApiError(message, 500);
}

async function fetchAllRows<T = Record<string, unknown>>(
  sb: SupabaseClient,
  tableName: string,
  orderColumn?: string,
  ascending = true
): Promise<T[]> {
  const all: T[] = [];
  const pageSize = 1000;
  let from = 0;
  let safety = 0;

  while (safety < 200) {
    safety += 1;
    let query = sb.from(tableName).select('*').range(from, from + pageSize - 1);
    if (orderColumn) query = query.order(orderColumn, { ascending });
    const { data, error } = await query;
    if (error) throw new Error(`Failed loading ${tableName}: ${error.message}`);
    const chunk = (data || []) as T[];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

async function fetchAllByEq<T = Record<string, unknown>>(
  sb: SupabaseClient,
  tableName: string,
  eqColumn: string,
  eqValue: string,
  orderColumn?: string,
  ascending = true
): Promise<T[]> {
  const all: T[] = [];
  const pageSize = 1000;
  let from = 0;
  let safety = 0;

  while (safety < 200) {
    safety += 1;
    let query = sb.from(tableName).select('*').eq(eqColumn, eqValue).range(from, from + pageSize - 1);
    if (orderColumn) query = query.order(orderColumn, { ascending });
    const { data, error } = await query;
    if (error) throw new Error(`Failed loading ${tableName}: ${error.message}`);
    const chunk = (data || []) as T[];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

async function fetchSettings(sb: SupabaseClient): Promise<ShopSettings> {
  const { data } = await sb.from('settings').select('*').eq('id', 1).maybeSingle();
  if (!data) return { ...DEFAULT_SETTINGS };
  return {
    id: 1,
    shop_name: data.shop_name || DEFAULT_SETTINGS.shop_name,
    owner_name: data.owner_name || DEFAULT_SETTINGS.owner_name,
    address: data.address || '',
    license: data.license || '',
    upi: data.upi || '',
    phone: data.phone || '',
    email: data.email || '',
    logo: data.logo || '',
    updated_at: data.updated_at,
  };
}

function buildProductDbPayload(p: {
  name: string;
  category?: string;
  dual: boolean;
  unit?: string | null;
  price?: number | null;
  base_unit?: string | null;
  pack_unit?: string | null;
  pack_size?: number | null;
  price_base?: number;
  price_pack?: number;
  cost?: number;
  cost_pack?: number;
  stock?: number;
  low_stock_alert?: number;
  primary_unit?: 'base_unit' | 'pack_unit';
}): Record<string, unknown> {
  if (p.dual) {
    const packSize = Number(p.pack_size || 1);
    const { costBase } = computeDualUnitCost({
      packSize,
      costPack: p.cost_pack,
      costBase: p.cost,
    });
    const sellPair = computeDualUnitCost({
      packSize,
      costPack: Number(p.price_pack || 0) > 0 && Number(p.price_base || 0) <= 0 ? Number(p.price_pack) : undefined,
      costBase: Number(p.price_base || 0),
    });
    const finalPriceBase = Number(p.price_base || 0) > 0 ? round4(Number(p.price_base)) : sellPair.costBase;
    const finalPricePack = Number(p.price_pack || 0) > 0 ? round4(Number(p.price_pack)) : sellPair.costPack;
    return {
      name: p.name,
      category: p.category || '',
      dual: true,
      base_unit: p.base_unit || 'kg',
      pack_unit: p.pack_unit || 'bag',
      pack_size: packSize,
      price_base: finalPriceBase,
      price_pack: finalPricePack,
      cost: costBase,
      stock: round4(Number(p.stock || 0)),
      low_stock_alert: Number(p.low_stock_alert || 0),
      primary_unit: p.primary_unit || 'base_unit',
      unit: null,
      price: null,
    };
  }
  return {
    name: p.name,
    category: p.category || '',
    dual: false,
    unit: p.unit || 'kg',
    price: round4(Number(p.price || 0)),
    cost: round4(Number(p.cost || 0)),
    stock: round4(Number(p.stock || 0)),
    low_stock_alert: Number(p.low_stock_alert || 0),
    base_unit: null,
    pack_unit: null,
    pack_size: null,
    price_base: 0,
    price_pack: 0,
    primary_unit: 'base_unit',
  };
}

async function tryInsertProductBatch(
  sb: SupabaseClient,
  row: {
    product_id: string;
    supplier_invoice_id?: string | null;
    supplier_invoice_item_id?: string | null;
    source: 'opening' | 'purchase' | 'restock' | 'return' | 'manual';
    received_date: string;
    unit_cost: number;
    qty_received: number;
    qty_remaining: number;
    notes?: string;
  }
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await sb.from('product_batches').insert({
    product_id: row.product_id,
    supplier_invoice_id: row.supplier_invoice_id ?? null,
    supplier_invoice_item_id: row.supplier_invoice_item_id ?? null,
    source: row.source,
    received_date: row.received_date,
    unit_cost: round4(row.unit_cost),
    qty_received: round4(row.qty_received),
    qty_remaining: round4(row.qty_remaining),
    notes: row.notes || '',
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

async function reversePurchaseBillStock(
  sb: SupabaseClient,
  billId: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const batchRes = await sb.from('product_batches').select('*').eq('supplier_invoice_id', billId);
  if (batchRes.error) {
    if (isMissingRelationOrColumn(batchRes.error.message)) return { ok: true };
    return { ok: false, status: 400, error: batchRes.error.message };
  }
  const batches = (batchRes.data || []) as ProductBatch[];
  if (batches.length === 0) return { ok: true };

  for (const b of batches) {
    const received = round4(Number(b.qty_received || 0));
    const remaining = round4(Number(b.qty_remaining || 0));
    if (remaining + 0.0001 < received) {
      return {
        ok: false,
        status: 409,
        error:
          'Some stock from this purchase bill has already been sold (FIFO history). Reverse those sales before editing or deleting this bill.',
      };
    }
  }

  for (const b of batches) {
    const { data: prod } = await sb.from('products').select('stock').eq('id', b.product_id).maybeSingle();
    if (prod) {
      const nextStock = Math.max(0, round4(Number(prod.stock || 0) - Number(b.qty_received || 0)));
      await sb.from('products').update({ stock: nextStock }).eq('id', b.product_id);
    }
  }

  await sb.from('product_batches').delete().eq('supplier_invoice_id', billId);
  await sb.from('supplier_invoice_items').delete().eq('supplier_invoice_id', billId);

  const touchedProductIds = [...new Set(batches.map((b) => b.product_id))];
  for (const pid of touchedProductIds) {
    const { data: nextBatch } = await sb
      .from('product_batches')
      .select('unit_cost')
      .eq('product_id', pid)
      .gt('qty_remaining', 0)
      .order('received_date', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (nextBatch) {
      await sb.from('products').update({ cost: round4(Number(nextBatch.unit_cost || 0)) }).eq('id', pid);
    }
  }

  return { ok: true };
}

async function persistItemizedPurchaseLines(
  sb: SupabaseClient,
  billId: string,
  billDate: string,
  rawItems: {
    product_id?: string | null;
    product_name?: string;
    dual?: boolean;
    unit?: string;
    qty: number;
    rate: number;
    update_product_cost?: boolean;
    new_product?: Record<string, unknown>;
  }[],
  discount: number,
  paid: number
): Promise<
  | {
      ok: true;
      subtotal: number;
      discount: number;
      total: number;
      paid: number;
      itemsSaved: SupplierInvoiceItem[];
    }
  | { ok: false; status: number; error: string }
> {
  const existingProducts = await fetchAllRows<Product>(sb, 'products');
  const prodMap = new Map(existingProducts.map((p) => [p.id, p]));

  const resolved: {
    product: Product;
    unit: string;
    qty: number;
    rate: number;
    updateProductCost: boolean;
  }[] = [];

  for (const row of rawItems) {
    let prod: Product | undefined = row.product_id ? prodMap.get(row.product_id) : undefined;
    if (!prod && row.new_product) {
      const npParsed = productSchema.safeParse(row.new_product);
      if (!npParsed.success) {
        return { ok: false, status: 400, error: `New product error: ${zodErrorMsg(npParsed.error)}` };
      }
      const npPayload = buildProductDbPayload({ ...npParsed.data, stock: 0 });
      const { data: created, error: npErr } = await sb.from('products').insert(npPayload).select().single();
      if (npErr || !created) {
        return { ok: false, status: 400, error: npErr?.message || 'Could not create new product' };
      }
      prod = created as Product;
      prodMap.set(prod.id, prod);
    }
    if (!prod) {
      return { ok: false, status: 400, error: 'Each purchase line must select a product or create a new one' };
    }
    const defaultUnit = prod.dual ? prod.pack_unit || prod.base_unit || '' : prod.unit || '';
    resolved.push({
      product: prod,
      unit: row.unit || defaultUnit,
      qty: Number(row.qty),
      rate: Number(row.rate),
      updateProductCost: row.update_product_cost !== false,
    });
  }

  const calc = computeItemizedPurchaseTotals(
    resolved.map((r) => ({
      dual: r.product.dual,
      unit: r.unit,
      packUnit: r.product.pack_unit,
      packSize: r.product.pack_size,
      qty: r.qty,
      rate: r.rate,
    })),
    discount,
    paid
  );

  const itemsPayload = resolved.map((r, idx) => ({
    supplier_invoice_id: billId,
    product_id: r.product.id,
    product_name: r.product.name,
    dual: r.product.dual,
    unit: r.unit,
    base_unit: r.product.base_unit,
    pack_unit: r.product.pack_unit,
    pack_size: r.product.pack_size,
    qty: round4(r.qty),
    base_qty: calc.computedLines[idx].baseQty,
    rate: round4(r.rate),
    cost_per_base: calc.computedLines[idx].costPerBase,
    total: calc.computedLines[idx].total,
    update_product_cost: r.updateProductCost,
  }));

  const { data: insertedItems, error: itemsErr } = await sb
    .from('supplier_invoice_items')
    .insert(itemsPayload)
    .select();
  if (itemsErr) {
    if (isMissingRelationOrColumn(itemsErr.message)) {
      return {
        ok: false,
        status: 400,
        error:
          'Itemized purchase tables are missing in Supabase. Please run the updated supabase/schema.sql in your Supabase SQL Editor first.',
      };
    }
    return { ok: false, status: 400, error: itemsErr.message };
  }

  const savedItems = (insertedItems || []) as SupplierInvoiceItem[];
  for (let idx = 0; idx < resolved.length; idx++) {
    const r = resolved[idx];
    const line = calc.computedLines[idx];
    const savedLine = savedItems[idx];

    const batchRes = await tryInsertProductBatch(sb, {
      product_id: r.product.id,
      supplier_invoice_id: billId,
      supplier_invoice_item_id: savedLine?.id || null,
      source: 'purchase',
      received_date: billDate,
      unit_cost: line.costPerBase,
      qty_received: line.baseQty,
      qty_remaining: line.baseQty,
      notes: 'Purchase bill',
    });
    if (!batchRes.ok && batchRes.error && isMissingRelationOrColumn(batchRes.error)) {
      return {
        ok: false,
        status: 400,
        error:
          'FIFO product_batches table is missing in Supabase. Please run the updated supabase/schema.sql in your Supabase SQL Editor first.',
      };
    }

    const { data: freshProd } = await sb
      .from('products')
      .select('stock, cost')
      .eq('id', r.product.id)
      .maybeSingle();
    if (freshProd) {
      const updateObj: Record<string, unknown> = {
        stock: round4(Number(freshProd.stock || 0) + line.baseQty),
      };
      if (r.updateProductCost) {
        updateObj.cost = round4(line.costPerBase);
      }
      await sb.from('products').update(updateObj).eq('id', r.product.id);
    }
  }

  return {
    ok: true,
    subtotal: calc.subtotal,
    discount: calc.discount,
    total: calc.total,
    paid: calc.paid,
    itemsSaved: savedItems,
  };
}

function getActiveDirectLoginAt(): number | null {
  try {
    const raw = localStorage.getItem(SESSION_LOGIN_AT_KEY);
    if (!raw) return null;
    const loginAt = Number(raw);
    if (!Number.isFinite(loginAt) || loginAt <= 0) return null;
    if (Date.now() - loginAt >= SESSION_MAX_AGE_MS) return null;
    return loginAt;
  } catch {
    return null;
  }
}

function setDirectLoginAt(loginAt: number): void {
  try {
    localStorage.setItem(SESSION_LOGIN_AT_KEY, String(loginAt));
  } catch {
    // ignore storage quota errors
  }
}

function clearDirectLoginAt(): void {
  try {
    localStorage.removeItem(SESSION_LOGIN_AT_KEY);
  } catch {
    // ignore
  }
}

async function requireAuthedClient(): Promise<SupabaseClient> {
  const sb = getClient();
  const { data, error } = await sb.auth.getSession();
  if (error || !data.session) {
    throw new DirectApiError('Authentication required', 401);
  }
  if (!getActiveDirectLoginAt()) {
    clearDirectLoginAt();
    await sb.auth.signOut().catch(() => {});
    throw new DirectApiError(
      'Session expired after 72 hours. Please sign in again.',
      401,
      'SESSION_EXPIRED'
    );
  }
  return sb;
}

export async function directRequest<T>(
  method: string,
  rawPath: string,
  rawBody?: unknown
): Promise<T> {
  const upperMethod = method.toUpperCase();
  const [pathname, queryStr = ''] = rawPath.split('?');
  const query = new URLSearchParams(queryStr);
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;

  try {
    /* ==================== PUBLIC ROUTES ==================== */
    if (upperMethod === 'GET' && pathname === '/api/schema/grants') {
      return PERMISSIONS_FIX_SQL as unknown as T;
    }
    if (upperMethod === 'GET' && pathname === '/api/schema/seasons') {
      return seasonsMigrationSql as unknown as T;
    }
    if (upperMethod === 'GET' && pathname === '/api/schema') {
      return schemaSql as unknown as T;
    }
    if (upperMethod === 'POST' && pathname === '/api/calculator/eval') {
      const expr = typeof body.expression === 'string' ? body.expression : '';
      try {
        return { result: String(evaluateCalculatorExpression(expr)) } as unknown as T;
      } catch (err) {
        throw new DirectApiError((err as Error).message, 400);
      }
    }
    if (upperMethod === 'GET' && pathname === '/api/auth/status') {
      if (!isBrowserSupabaseConfigured()) {
        return {
          configured: false,
          authenticated: false,
          user: null,
          message: 'Supabase URL and anon key are not configured.',
        } as unknown as T;
      }
      const sb = getClient();
      const { data } = await sb.auth.getSession();
      const user = data.session?.user;
      if (!user) {
        clearDirectLoginAt();
        return {
          configured: true,
          authenticated: false,
          user: null,
        } as unknown as T;
      }
      const loginAt = getActiveDirectLoginAt();
      if (!loginAt) {
        clearDirectLoginAt();
        await sb.auth.signOut().catch(() => {});
        return {
          configured: true,
          authenticated: false,
          user: null,
        } as unknown as T;
      }
      return {
        configured: true,
        authenticated: true,
        user: { id: user.id, email: user.email || '' },
        loginAt,
        expiresAt: loginAt + SESSION_MAX_AGE_MS,
      } as unknown as T;
    }
    if (upperMethod === 'POST' && pathname === '/api/auth/login') {
      const sb = getClient();
      const parsed = loginSchema.safeParse(body);
      if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
      const { data, error } = await sb.auth.signInWithPassword({
        email: parsed.data.email,
        password: parsed.data.password,
      });
      if (error || !data.session || !data.user) {
        throw new DirectApiError(error?.message || 'Invalid email or password', 401);
      }
      const loginAt = Date.now();
      setDirectLoginAt(loginAt);
      return {
        user: { id: data.user.id, email: data.user.email || '' },
        loginAt,
        expiresAt: loginAt + SESSION_MAX_AGE_MS,
      } as unknown as T;
    }
    if (upperMethod === 'POST' && pathname === '/api/auth/logout') {
      clearDirectLoginAt();
      if (isBrowserSupabaseConfigured()) {
        await getClient().auth.signOut();
      }
      return { ok: true } as unknown as T;
    }
    const portalMatch = pathname.match(/^\/api\/portal\/([^/]+)$/);
    if (upperMethod === 'GET' && portalMatch) {
      const sb = getClient();
      const token = decodeURIComponent(portalMatch[1]).trim();
      if (!token || token.length < 4 || token.length > 128) {
        throw new DirectApiError('Invalid share link', 400);
      }
      const { data, error } = await sb.rpc('get_shared_customer_data', { t: token });
      if (error || !data) throw new DirectApiError('Customer portal link not found', 404);
      return data as unknown as T;
    }

    /* ==================== PROTECTED ROUTES ==================== */
    const sb = await requireAuthedClient();

    if (pathname === '/api/settings') {
      if (upperMethod === 'GET') return (await fetchSettings(sb)) as unknown as T;
      if (upperMethod === 'PUT') {
        const parsed = settingsSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const payload = { id: 1, ...parsed.data, updated_at: new Date().toISOString() };
        const { data, error } = await sb.from('settings').upsert(payload).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
    }

    /* -------- Seasons -------- */
    if (pathname === '/api/seasons') {
      if (upperMethod === 'GET') {
        return (await fetchSeasonsSafe(sb)) as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = seasonSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const { seasons, configured } = await fetchSeasonsSafe(sb);
        if (!configured) {
          throw new DirectApiError('Seasons table is not set up yet. Run the Seasons SQL migration in Supabase.', 400, 'SEASONS_NOT_CONFIGURED');
        }
        // Only 1 active season at a time: auto-close any currently active season if requested
        if (parsed.data.status !== 'ended') {
          const prevActive = seasons.filter((s) => s.status === 'active');
          for (const prev of prevActive) {
            await sb
              .from('seasons')
              .update({
                status: 'ended',
                ended_at: prev.ended_at || parsed.data.started_at || todayStr(),
              })
              .eq('id', prev.id);
          }
        }
        const { data, error } = await sb
          .from('seasons')
          .insert({
            name: parsed.data.name,
            status: parsed.data.status || 'active',
            started_at: parsed.data.started_at,
            ended_at: parsed.data.ended_at ?? null,
            notes: parsed.data.notes || '',
          })
          .select()
          .single();
        if (error) throw new DirectApiError(error.message, 400);
        if (body.recalcByDate) {
          await recalcSeasonsByDateRange(sb);
        }
        return data as unknown as T;
      }
    }

    if (upperMethod === 'POST' && pathname === '/api/seasons/recalc') {
      return (await recalcSeasonsByDateRange(sb)) as unknown as T;
    }

    if (upperMethod === 'POST' && pathname === '/api/seasons/assign') {
      const table = String(body.table || '') as SeasonTxTable;
      const id = String(body.id || '');
      const seasonId = body.season_id ? String(body.season_id) : null;
      if (!SEASON_TX_TABLES.some((t) => t.table === table) || !id) {
        throw new DirectApiError('Invalid record reference', 400);
      }
      await reassignSingleRecordSeason(sb, table, id, seasonId);
      return { ok: true } as unknown as T;
    }

    const seasonRenumberMatch = pathname.match(/^\/api\/seasons\/([^/]+)\/renumber$/);
    if (seasonRenumberMatch && upperMethod === 'POST') {
      const id = decodeURIComponent(seasonRenumberMatch[1]);
      return (await renumberSeasonInvoices(sb, id)) as unknown as T;
    }

    const seasonIdMatch = pathname.match(/^\/api\/seasons\/([^/]+)$/);
    if (seasonIdMatch) {
      const id = decodeURIComponent(seasonIdMatch[1]);
      if (upperMethod === 'PUT') {
        const parsed = seasonSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const { seasons, configured } = await fetchSeasonsSafe(sb);
        if (!configured) throw new DirectApiError('Seasons table is not set up yet.', 400);
        const existing = seasons.find((s) => s.id === id);
        if (!existing) throw new DirectApiError('Season not found', 404);
        const nextStatus = parsed.data.status || existing.status;
        if (nextStatus === 'active') {
          const others = seasons.filter((s) => s.status === 'active' && s.id !== id);
          for (const prev of others) {
            await sb
              .from('seasons')
              .update({ status: 'ended', ended_at: prev.ended_at || todayStr() })
              .eq('id', prev.id);
          }
        }
        const { data, error } = await sb
          .from('seasons')
          .update({
            name: parsed.data.name,
            status: nextStatus,
            started_at: parsed.data.started_at,
            ended_at: parsed.data.ended_at ?? null,
            notes: parsed.data.notes || '',
          })
          .eq('id', id)
          .select()
          .single();
        if (error) throw new DirectApiError(error.message, 400);

        const datesChanged =
          existing.started_at !== parsed.data.started_at ||
          (existing.ended_at || null) !== (parsed.data.ended_at || null);
        let recalcUpdated = 0;
        if (datesChanged || body.recalcByDate) {
          const r = await recalcSeasonsByDateRange(sb);
          recalcUpdated = r.updated;
        }
        return { ...data, recalcUpdated } as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const count = await countSeasonRecords(sb, id);
        if (count > 0) {
          throw new DirectApiError(
            `Cannot delete season with ${count} linked records. Reassign them first.`,
            400
          );
        }
        const { error } = await sb.from('seasons').delete().eq('id', id);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    if (upperMethod === 'GET' && pathname === '/api/dashboard') {
      const seasonParam = String(query.get('season') || 'all');
      const isSpecificSeason = seasonParam !== 'all' && seasonParam !== 'unassigned';
      const [customers, products, rawInvoices, suppliers, rawSupplierInvoices, rawSupplierPayments, seasonRes] =
        await Promise.all([
          fetchAllRows<Customer>(sb, 'customers', 'created_at', false),
          fetchAllRows<Product>(sb, 'products', 'name', true),
          fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
          fetchAllRows<Supplier>(sb, 'suppliers', 'name', true),
          fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices', 'bill_date', false),
          fetchAllRows<SupplierPayment>(sb, 'supplier_payments', 'payment_date', false),
          isSpecificSeason ? fetchSeasonsSafe(sb) : Promise.resolve({ seasons: [], configured: false }),
        ]);
      const selectedSeasonObj = isSpecificSeason
        ? seasonRes.seasons.find((s) => s.id === seasonParam) || null
        : null;
      const invoices = filterBySeason(rawInvoices, seasonParam);
      const supplierInvoices = filterBySeason(rawSupplierInvoices, seasonParam);
      const supplierPayments = filterBySeason(rawSupplierPayments, seasonParam);
      const summary = computeDashboardSummary({
        customers,
        products,
        invoices,
        suppliers,
        supplierInvoices,
        supplierPayments,
        season: selectedSeasonObj,
      });
      // Keep real Supplier Due carried forward across ALL seasons!
      const allTimeSup = computeDashboardSummary({
        customers,
        products,
        invoices: rawInvoices,
        suppliers,
        supplierInvoices: rawSupplierInvoices,
        supplierPayments: rawSupplierPayments,
      });
      return {
        ...summary,
        supplierDue: allTimeSup.supplierDue,
        suppliersWithDue: allTimeSup.suppliersWithDue,
        suppliersDueList: allTimeSup.suppliersDueList,
      } as unknown as T;
    }

    /* -------- Customers -------- */
    if (pathname === '/api/customers') {
      if (upperMethod === 'GET') {
        const customers = await fetchAllRows<Customer>(sb, 'customers', 'created_at', false);
        return {
          customers,
          summary: {
            count: customers.length,
            totalBought: round2(customers.reduce((s, c) => s + Number(c.total_bought || 0), 0)),
            totalPaid: round2(customers.reduce((s, c) => s + Number(c.total_paid || 0), 0)),
            totalDue: round2(customers.reduce((s, c) => s + Number(c.due || 0), 0)),
          },
        } as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = customerSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.joined_date)) throw new DirectApiError('Future dates are not allowed', 400);
        let { data, error } = await sb.from('customers').insert(parsed.data).select().single();
        if (error && /farmer_id/i.test(error.message)) {
          if (parsed.data.farmer_id) {
            throw new DirectApiError(
              "Your database needs the Farmer ID column first. Run: ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS farmer_id text DEFAULT ''; in Supabase SQL Editor.",
              400
            );
          }
          const { farmer_id: _omit, ...withoutFarmer } = parsed.data;
          void _omit;
          ({ data, error } = await sb.from('customers').insert(withoutFarmer).select().single());
        }
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
    }

    const custOldDueMatch = pathname.match(/^\/api\/customers\/([^/]+)\/old-due$/);
    if (upperMethod === 'POST' && custOldDueMatch) {
      const parsed = oldDueSchema.safeParse({ ...body, customer_id: decodeURIComponent(custOldDueMatch[1]) });
      if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
      if (isFutureDate(parsed.data.invoice_date)) throw new DirectApiError('Future dates are not allowed', 400);
      const amt = round2(parsed.data.amount);
      const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.invoice_date);
      const oldDuePayload: Record<string, unknown> = {
        invoice_no: `OLD-${Date.now().toString().slice(-6)}`,
        customer_id: parsed.data.customer_id,
        subtotal: amt,
        discount: 0,
        total: amt,
        paid: 0,
        due: amt,
        notes: 'Opening Balance / Old Due',
        invoice_date: parsed.data.invoice_date,
        tx_time: parsed.data.tx_time,
      };
      if (sRes.hasColumn) oldDuePayload.season_id = sRes.seasonId;
      const { data, error } = await sb
        .from('invoices')
        .insert(oldDuePayload)
        .select()
        .single();
      if (error) throw new DirectApiError(error.message, 400);
      return data as unknown as T;
    }

    const custIdMatch = pathname.match(/^\/api\/customers\/([^/]+)$/);
    if (custIdMatch) {
      const id = decodeURIComponent(custIdMatch[1]);
      if (upperMethod === 'GET') {
        const { data: customer, error } = await sb.from('customers').select('*').eq('id', id).maybeSingle();
        if (error || !customer) throw new DirectApiError('Customer not found', 404);
        const [invoices, payments] = await Promise.all([
          fetchAllByEq<Invoice>(sb, 'invoices', 'customer_id', id, 'invoice_date', false),
          fetchAllByEq<Payment>(sb, 'payments', 'customer_id', id, 'payment_date', false),
        ]);
        return { customer, invoices, payments, statement: computeCustomerStatement(invoices, payments) } as unknown as T;
      }
      if (upperMethod === 'PUT') {
        const parsed = customerSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.joined_date)) throw new DirectApiError('Future dates are not allowed', 400);
        let { data, error } = await sb.from('customers').update(parsed.data).eq('id', id).select().single();
        if (error && /farmer_id/i.test(error.message)) {
          if (parsed.data.farmer_id) {
            throw new DirectApiError(
              "Your database needs the Farmer ID column first. Run: ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS farmer_id text DEFAULT ''; in Supabase SQL Editor.",
              400
            );
          }
          const { farmer_id: _omit, ...withoutFarmer } = parsed.data;
          void _omit;
          ({ data, error } = await sb.from('customers').update(withoutFarmer).eq('id', id).select().single());
        }
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const { error } = await sb.from('customers').delete().eq('id', id);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    /* -------- Payments -------- */
    if (upperMethod === 'POST' && pathname === '/api/payments') {
      const parsed = paymentSchema.safeParse(body);
      if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
      if (isFutureDate(parsed.data.payment_date)) throw new DirectApiError('Future dates are not allowed', 400);
      const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.payment_date);
      const payPayload: Record<string, unknown> = {
        customer_id: parsed.data.customer_id,
        amount: round2(parsed.data.amount),
        mode: parsed.data.mode,
        notes: parsed.data.notes,
        payment_date: parsed.data.payment_date,
        tx_time: parsed.data.tx_time,
      };
      if (sRes.hasColumn) payPayload.season_id = sRes.seasonId;
      const { data, error } = await sb.from('payments').insert(payPayload).select().single();
      if (error) throw new DirectApiError(error.message, 400);
      return data as unknown as T;
    }

    const payIdMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (payIdMatch) {
      const id = decodeURIComponent(payIdMatch[1]);
      if (upperMethod === 'PUT') {
        const parsed = paymentSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.payment_date)) throw new DirectApiError('Future dates are not allowed', 400);
        const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.payment_date);
        const payUpd: Record<string, unknown> = {
          amount: round2(parsed.data.amount),
          mode: parsed.data.mode,
          notes: parsed.data.notes,
          payment_date: parsed.data.payment_date,
          tx_time: parsed.data.tx_time,
        };
        if (sRes.hasColumn) payUpd.season_id = sRes.seasonId;
        const { data, error } = await sb
          .from('payments')
          .update(payUpd)
          .eq('id', id)
          .select()
          .single();
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const { error } = await sb.from('payments').delete().eq('id', id);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    /* -------- Products -------- */
    if (upperMethod === 'POST' && pathname === '/api/products/calc-dual-cost') {
      const packSize = Number(body.pack_size || 1);
      const costPack = body.cost_pack !== undefined ? Number(body.cost_pack) : undefined;
      const costBase = body.cost_base !== undefined ? Number(body.cost_base) : undefined;
      return computeDualUnitCost({ packSize, costPack, costBase }) as unknown as T;
    }

    if (pathname === '/api/products') {
      if (upperMethod === 'GET') {
        const raw = await fetchAllRows<Product>(sb, 'products', 'name', true);
        return computeInventorySummary(raw) as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = productSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const p = parsed.data;
        const payload = buildProductDbPayload(p);
        const existingAll = await fetchAllRows<Product>(sb, 'products');
        const duplicate = existingAll.find(
          (x) =>
            x.name.toLowerCase() === p.name.toLowerCase() &&
            (x.unit === payload.unit || x.base_unit === payload.base_unit) &&
            (Number(x.price) === Number(payload.price) || Number(x.price_pack) === Number(payload.price_pack))
        );
        const { data, error } = duplicate
          ? await sb.from('products').update(payload).eq('id', duplicate.id).select().single()
          : await sb.from('products').insert(payload).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        const saved = data as Product;
        if (!duplicate && Number(saved.stock || 0) > 0) {
          await tryInsertProductBatch(sb, {
            product_id: saved.id,
            source: 'opening',
            received_date: todayStr(),
            unit_cost: Number(saved.cost || 0),
            qty_received: Number(saved.stock || 0),
            qty_remaining: Number(saved.stock || 0),
            notes: 'Opening stock',
          });
        }
        return { product: enrichProduct(saved), updatedExisting: Boolean(duplicate) } as unknown as T;
      }
    }

    const prodBatchesMatch = pathname.match(/^\/api\/products\/([^/]+)\/batches$/);
    if (upperMethod === 'GET' && prodBatchesMatch) {
      const id = decodeURIComponent(prodBatchesMatch[1]);
      const { data, error } = await sb
        .from('product_batches')
        .select('*')
        .eq('product_id', id)
        .order('received_date', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) {
        if (isMissingRelationOrColumn(error.message)) return { batches: [], needsMigration: true } as unknown as T;
        throw new DirectApiError(error.message, 400);
      }
      return { batches: (data || []) as ProductBatch[], needsMigration: false } as unknown as T;
    }

    const prodRestockMatch = pathname.match(/^\/api\/products\/([^/]+)\/restock$/);
    if (upperMethod === 'POST' && prodRestockMatch) {
      const id = decodeURIComponent(prodRestockMatch[1]);
      const parsed = restockSchema.safeParse(body);
      if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
      const { data: product, error } = await sb.from('products').select('*').eq('id', id).single();
      if (error || !product) throw new DirectApiError('Product not found', 404);
      const { addedBaseQty, newStock } = computeRestockNewStock({
        product: product as Product,
        qty: parsed.data.qty,
        addType: parsed.data.add_type,
      });
      const { data: updated, error: updErr } = await sb
        .from('products')
        .update({ stock: newStock })
        .eq('id', id)
        .select()
        .single();
      if (updErr) throw new DirectApiError(updErr.message, 400);
      await tryInsertProductBatch(sb, {
        product_id: id,
        source: 'restock',
        received_date: todayStr(),
        unit_cost: Number((product as Product).cost || 0),
        qty_received: addedBaseQty,
        qty_remaining: addedBaseQty,
        notes: 'Manual restock',
      });
      return { product: enrichProduct(updated as Product), addedBaseQty } as unknown as T;
    }

    const prodIdMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodIdMatch) {
      const id = decodeURIComponent(prodIdMatch[1]);
      if (upperMethod === 'PUT') {
        const parsed = productSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const payload = buildProductDbPayload(parsed.data);
        const { data, error } = await sb.from('products').update(payload).eq('id', id).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        return { product: enrichProduct(data as Product) } as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const { error } = await sb.from('products').delete().eq('id', id);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    /* -------- Invoices -------- */
    if (upperMethod === 'POST' && pathname === '/api/invoices/preview') {
      const lines = Array.isArray(body.lines) ? body.lines : [];
      return computeInvoiceTotals(lines, Number(body.discount || 0), Number(body.paid || 0)) as unknown as T;
    }

    if (pathname === '/api/invoices') {
      if (upperMethod === 'GET') {
        const seasonParam = String(query.get('season') || 'all');
        const [rawInvoices, customers] = await Promise.all([
          fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
          fetchAllRows<Customer>(sb, 'customers', 'name', true),
        ]);
        const invoices = filterBySeason(rawInvoices, seasonParam);
        const custMap = new Map(customers.map((c) => [c.id, c]));
        return {
          invoices: invoices.map((i) => ({
            ...i,
            customerName: (i.customer_id && custMap.get(i.customer_id)?.name) || 'Walk-in',
            customerPhone: (i.customer_id && custMap.get(i.customer_id)?.phone) || '',
          })),
          summary: {
            count: invoices.length,
            totalSales: round2(invoices.reduce((s, i) => s + Number(i.total || 0), 0)),
            totalPaid: round2(invoices.reduce((s, i) => s + Number(i.paid || 0), 0)),
            totalDue: round2(invoices.reduce((s, i) => s + Number(i.due || 0), 0)),
          },
        } as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = createInvoiceSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.invoice_date)) throw new DirectApiError('Future dates are not allowed', 400);
        const [products, existingInvoices] = await Promise.all([
          fetchAllRows<Product>(sb, 'products'),
          fetchAllRows<Invoice>(sb, 'invoices'),
        ]);
        const normalizedLines = parsed.data.lines.map((l) => ({
          product_id: l.product_id ?? null,
          product_name: l.product_name,
          dual: l.dual,
          base_unit: l.base_unit ?? null,
          pack_unit: l.pack_unit ?? null,
          pack_size: l.pack_size ?? null,
          price_base: round4(l.price_base),
          price_pack: round4(l.price_pack),
          unit: l.unit ?? null,
          qty: Number(l.qty),
          price: round4(l.price),
        }));
        const stockCheck = checkStockAvailability(products, normalizedLines);
        if (!stockCheck.ok) {
          throw new DirectApiError(
            `Not enough stock for ${stockCheck.productName}: need ${stockCheck.need} ${stockCheck.unit}, available ${stockCheck.available} ${stockCheck.unit}`,
            400
          );
        }
        const totals = computeInvoiceTotals(normalizedLines, parsed.data.discount, parsed.data.paid);
        const seasonRes = await resolveSeasonIdForTx(
          sb,
          parsed.data.season_id,
          parsed.data.invoice_date
        );
        const invoiceNo = computeNextInvoiceNo(
          existingInvoices,
          seasonRes.season,
          parsed.data.invoice_date
        );
        const invPayload: Record<string, unknown> = {
          invoice_no: invoiceNo,
          customer_id: parsed.data.customer_id || null,
          subtotal: totals.subtotal,
          discount: totals.discount,
          total: totals.total,
          paid: totals.paid,
          due: totals.due,
          notes: parsed.data.notes,
          invoice_date: parsed.data.invoice_date,
          tx_time: parsed.data.tx_time,
        };
        if (seasonRes.hasColumn) invPayload.season_id = seasonRes.seasonId;
        const { data: createdInv, error: invErr } = await sb
          .from('invoices')
          .insert(invPayload)
          .select()
          .single();
        if (invErr || !createdInv) throw new DirectApiError(invErr?.message || 'Could not create invoice', 400);

        const fifoPlans: {
          productId: string | null;
          ded: number;
          costBasis: number;
          cogsTotal: number;
          allocations: BatchAllocation[];
          batchUpdates: { id: string; qty_remaining: number }[];
          nextActiveUnitCost: number | null;
        }[] = [];

        for (const l of normalizedLines) {
          const ded = lineDeductBaseQty(l);
          if (!l.product_id) {
            fifoPlans.push({
              productId: null,
              ded,
              costBasis: 0,
              cogsTotal: 0,
              allocations: [],
              batchUpdates: [],
              nextActiveUnitCost: null,
            });
            continue;
          }
          const prod = products.find((x) => x.id === l.product_id);
          const fallbackCost = prod ? Number(prod.cost || 0) : 0;
          const batchRes = await sb
            .from('product_batches')
            .select('*')
            .eq('product_id', l.product_id)
            .gt('qty_remaining', 0)
            .order('received_date', { ascending: true })
            .order('created_at', { ascending: true });
          const batches = batchRes.error ? [] : ((batchRes.data || []) as ProductBatch[]);
          const fifo = allocateFifoCost({ batches, qtyNeeded: ded, fallbackUnitCost: fallbackCost });
          fifoPlans.push({
            productId: l.product_id,
            ded,
            costBasis: fifo.weightedCostPerBase,
            cogsTotal: fifo.cogsTotal,
            allocations: fifo.allocations,
            batchUpdates: fifo.updates,
            nextActiveUnitCost: fifo.nextActiveUnitCost,
          });
        }

        const baseItemRows = normalizedLines.map((l, idx) => ({
          invoice_id: createdInv.id,
          ...l,
          total: totals.lineTotals[idx],
        }));
        const itemRowsWithFifo = baseItemRows.map((row, idx) => ({
          ...row,
          cost_basis: fifoPlans[idx].costBasis,
          cogs_total: fifoPlans[idx].cogsTotal,
          batch_allocations: fifoPlans[idx].allocations,
        }));

        let itemsErr = (await sb.from('invoice_items').insert(itemRowsWithFifo)).error;
        if (itemsErr && isMissingRelationOrColumn(itemsErr.message)) {
          itemsErr = (await sb.from('invoice_items').insert(baseItemRows)).error;
        }
        if (itemsErr) {
          await sb.from('invoices').delete().eq('id', createdInv.id);
          throw new DirectApiError(`Items could not be saved: ${itemsErr.message}`, 400);
        }

        for (const plan of fifoPlans) {
          if (!plan.productId) continue;
          for (const upd of plan.batchUpdates) {
            await sb.from('product_batches').update({ qty_remaining: upd.qty_remaining }).eq('id', upd.id);
          }
          const { data: freshProd } = await sb
            .from('products')
            .select('stock, cost')
            .eq('id', plan.productId)
            .maybeSingle();
          if (freshProd) {
            const updateObj: Record<string, unknown> = {
              stock: round4(Number(freshProd.stock) - plan.ded),
            };
            if (plan.nextActiveUnitCost !== null) updateObj.cost = round4(plan.nextActiveUnitCost);
            await sb.from('products').update(updateObj).eq('id', plan.productId);
          }
        }
        return { invoice: createdInv, items: itemRowsWithFifo } as unknown as T;
      }
    }

    const invNumberMatch = pathname.match(/^\/api\/invoices\/([^/]+)\/number$/);
    if (invNumberMatch && upperMethod === 'PUT') {
      const id = decodeURIComponent(invNumberMatch[1]);
      try {
        return (await updateInvoiceNumber(sb, id, String(body.invoice_no || ''))) as unknown as T;
      } catch (err) {
        throw new DirectApiError(err instanceof Error ? err.message : 'Could not update invoice number', 400);
      }
    }

    const invIdMatch = pathname.match(/^\/api\/invoices\/([^/]+)$/);
    if (invIdMatch) {
      const id = decodeURIComponent(invIdMatch[1]);
      if (upperMethod === 'GET') {
        const { data: invoice, error } = await sb.from('invoices').select('*').eq('id', id).maybeSingle();
        if (error || !invoice) throw new DirectApiError('Invoice not found', 404);
        const [{ data: items }, custRes] = await Promise.all([
          sb.from('invoice_items').select('*').eq('invoice_id', invoice.id),
          invoice.customer_id
            ? sb.from('customers').select('*').eq('id', invoice.customer_id).maybeSingle()
            : Promise.resolve({ data: null }),
        ]);
        return { invoice, items: items || [], customer: custRes.data || null } as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const { data: freshItems, error: fetchErr } = await sb
          .from('invoice_items')
          .select('*')
          .eq('invoice_id', id);
        if (fetchErr) throw new DirectApiError(`Cannot fetch items: ${fetchErr.message}`, 400);
        const restored: string[] = [];
        const failures: string[] = [];
        for (const it of (freshItems || []) as InvoiceItem[]) {
          if (!it.product_id) continue;
          const { data: freshProd } = await sb
            .from('products')
            .select('stock')
            .eq('id', it.product_id)
            .maybeSingle();
          if (!freshProd) {
            failures.push(`${it.product_name} (product deleted)`);
            continue;
          }
          const allocs = Array.isArray(it.batch_allocations) ? it.batch_allocations : [];
          for (const a of allocs) {
            if (!a.batch_id) continue;
            const { data: batch } = await sb
              .from('product_batches')
              .select('qty_remaining, qty_received')
              .eq('id', a.batch_id)
              .maybeSingle();
            if (batch) {
              const nextRem = Math.min(
                round4(Number(batch.qty_received || 0)),
                round4(Number(batch.qty_remaining || 0) + Number(a.qty || 0))
              );
              await sb.from('product_batches').update({ qty_remaining: nextRem }).eq('id', a.batch_id);
            }
          }
          const baseQty = lineDeductBaseQty(it);
          const { error: stkErr } = await sb
            .from('products')
            .update({ stock: round4(Number(freshProd.stock) + baseQty) })
            .eq('id', it.product_id);
          if (stkErr) failures.push(`${it.product_name} (${stkErr.message})`);
          else restored.push(`${it.product_name} +${baseQty}`);
        }
        if (failures.length > 0) {
          throw new DirectApiError(
            `Stock restore failed for: ${failures.join(', ')}. Invoice was not deleted.`,
            409
          );
        }
        const { error: delErr } = await sb.from('invoices').delete().eq('id', id);
        if (delErr) throw new DirectApiError(delErr.message, 400);
        return { ok: true, restored } as unknown as T;
      }
    }

    /* -------- Suppliers & Purchases -------- */
    if (pathname === '/api/suppliers') {
      if (upperMethod === 'GET') {
        const [suppliers, bills, payments] = await Promise.all([
          fetchAllRows<Supplier>(sb, 'suppliers', 'name', true),
          fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices', 'bill_date', false),
          fetchAllRows<SupplierPayment>(sb, 'supplier_payments', 'payment_date', false),
        ]);
        const list = suppliers.map((s) => ({ ...s, totals: computeSupplierTotals(s, bills, payments) }));
        return {
          suppliers: list,
          summary: {
            count: list.length,
            totalPurchase: round2(list.reduce((sum, s) => sum + s.totals.total_purchase, 0)),
            totalPaid: round2(list.reduce((sum, s) => sum + s.totals.total_paid, 0)),
            totalDue: round2(list.reduce((sum, s) => sum + s.totals.total_due, 0)),
          },
        } as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = supplierSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const { data, error } = await sb.from('suppliers').insert(parsed.data).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
    }

    const supIdMatch = pathname.match(/^\/api\/suppliers\/([^/]+)$/);
    if (supIdMatch) {
      const id = decodeURIComponent(supIdMatch[1]);
      if (upperMethod === 'GET') {
        const { data: supplier, error } = await sb.from('suppliers').select('*').eq('id', id).maybeSingle();
        if (error || !supplier) throw new DirectApiError('Supplier not found', 404);
        const [rawBills, payments] = await Promise.all([
          fetchAllByEq<SupplierInvoice>(sb, 'supplier_invoices', 'supplier_id', id, 'bill_date', false),
          fetchAllByEq<SupplierPayment>(sb, 'supplier_payments', 'supplier_id', id, 'payment_date', false),
        ]);
        const itemsByBill = new Map<string, SupplierInvoiceItem[]>();
        if (rawBills.length > 0) {
          const itemsRes = await sb
            .from('supplier_invoice_items')
            .select('*')
            .in(
              'supplier_invoice_id',
              rawBills.map((b) => b.id)
            );
          if (!itemsRes.error && itemsRes.data) {
            for (const it of itemsRes.data as SupplierInvoiceItem[]) {
              const bid = String(it.supplier_invoice_id || '');
              if (!bid) continue;
              const arr = itemsByBill.get(bid) || [];
              arr.push(it);
              itemsByBill.set(bid, arr);
            }
          }
        }
        const bills = rawBills.map((b) => {
          const items = itemsByBill.get(b.id) || [];
          return {
            ...b,
            bill_mode: (b.bill_mode || (items.length > 0 ? 'itemized' : 'amount')) as 'amount' | 'itemized',
            item_count: items.length,
            items,
          };
        });
        return {
          supplier,
          totals: computeSupplierTotals(supplier as Supplier, bills, payments),
          bills,
          payments,
        } as unknown as T;
      }
      if (upperMethod === 'PUT') {
        const parsed = supplierSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const { data, error } = await sb.from('suppliers').update(parsed.data).eq('id', id).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const { error } = await sb.from('suppliers').delete().eq('id', id);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    if (pathname === '/api/purchases') {
      if (upperMethod === 'GET') {
        const seasonParam = String(query.get('season') || 'all');
        const [rawBills, suppliers, rawPayments] = await Promise.all([
          fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices', 'bill_date', false),
          fetchAllRows<Supplier>(sb, 'suppliers', 'name', true),
          fetchAllRows<SupplierPayment>(sb, 'supplier_payments', 'payment_date', false),
        ]);
        const bills = filterBySeason(rawBills, seasonParam);
        const payments = filterBySeason(rawPayments, seasonParam);
        const countMap = new Map<string, number>();
        const itemsRes = await sb.from('supplier_invoice_items').select('supplier_invoice_id');
        if (!itemsRes.error && itemsRes.data) {
          for (const r of itemsRes.data as { supplier_invoice_id: string }[]) {
            countMap.set(r.supplier_invoice_id, (countMap.get(r.supplier_invoice_id) || 0) + 1);
          }
        }
        const supMap = new Map(suppliers.map((s) => [s.id, s]));
        const total = round2(bills.reduce((s, b) => s + Number(b.total || 0), 0));
        const paid = round2(
          bills.reduce((s, b) => s + Number(b.paid || 0), 0) +
            payments.reduce((s, p) => s + Number(p.amount || 0), 0)
        );
        return {
          bills: bills.map((b) => {
            const itemCount = countMap.get(b.id) || 0;
            return {
              ...b,
              bill_mode: (b.bill_mode || (itemCount > 0 ? 'itemized' : 'amount')) as 'amount' | 'itemized',
              item_count: itemCount,
              supplierName: supMap.get(b.supplier_id)?.name || '-',
              balance: round2(Number(b.total || 0) - Number(b.paid || 0)),
            };
          }),
          summary: { total, paid, due: Math.max(0, round2(total - paid)), count: bills.length },
        } as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = supplierInvoiceSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.bill_date)) throw new DirectApiError('Future dates are not allowed', 400);
        const mode = parsed.data.bill_mode || 'amount';
        if (mode === 'itemized' && (!parsed.data.items || parsed.data.items.length === 0)) {
          throw new DirectApiError('Add at least one product line for an itemized bill', 400);
        }
        const initialCalc = computePurchaseBillTotals(
          parsed.data.subtotal,
          parsed.data.discount,
          parsed.data.paid
        );
        const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.bill_date);
        const baseRow: Record<string, unknown> = {
          supplier_id: parsed.data.supplier_id,
          bill_no: parsed.data.bill_no,
          bill_date: parsed.data.bill_date,
          tx_time: parsed.data.tx_time,
          subtotal: initialCalc.subtotal,
          discount: initialCalc.discount,
          total: initialCalc.total,
          paid: initialCalc.paid,
          notes: parsed.data.notes,
        };
        if (sRes.hasColumn) baseRow.season_id = sRes.seasonId;
        let createRes = await sb
          .from('supplier_invoices')
          .insert({ ...baseRow, bill_mode: mode })
          .select()
          .single();
        if (createRes.error && isMissingRelationOrColumn(createRes.error.message)) {
          if (mode === 'itemized') {
            throw new DirectApiError(
              'Itemized purchase columns/tables are missing in Supabase. Please run the updated supabase/schema.sql in your Supabase SQL Editor first.',
              400
            );
          }
          createRes = await sb.from('supplier_invoices').insert(baseRow).select().single();
        }
        if (createRes.error || !createRes.data) {
          throw new DirectApiError(createRes.error?.message || 'Could not save bill', 400);
        }
        const createdBill = createRes.data as SupplierInvoice;
        if (mode === 'itemized') {
          const result = await persistItemizedPurchaseLines(
            sb,
            createdBill.id,
            parsed.data.bill_date,
            parsed.data.items,
            parsed.data.discount,
            parsed.data.paid
          );
          if (!result.ok) {
            await sb.from('supplier_invoices').delete().eq('id', createdBill.id);
            throw new DirectApiError(result.error, result.status);
          }
          const { data: updatedBill } = await sb
            .from('supplier_invoices')
            .update({
              subtotal: result.subtotal,
              discount: result.discount,
              total: result.total,
              paid: result.paid,
            })
            .eq('id', createdBill.id)
            .select()
            .single();
          return {
            ...(updatedBill || createdBill),
            bill_mode: 'itemized',
            item_count: result.itemsSaved.length,
            items: result.itemsSaved,
          } as unknown as T;
        }
        return { ...createdBill, bill_mode: 'amount', item_count: 0, items: [] } as unknown as T;
      }
    }

    const purchaseIdMatch = pathname.match(/^\/api\/purchases\/([^/]+)$/);
    if (purchaseIdMatch) {
      const billId = decodeURIComponent(purchaseIdMatch[1]);
      if (upperMethod === 'PUT') {
        const parsed = supplierInvoiceSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const mode = parsed.data.bill_mode || 'amount';
        if (mode === 'itemized' && (!parsed.data.items || parsed.data.items.length === 0)) {
          throw new DirectApiError('Add at least one product line for an itemized bill', 400);
        }
        const rev = await reversePurchaseBillStock(sb, billId);
        if (!rev.ok) throw new DirectApiError(rev.error, rev.status);
        const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.bill_date);
        if (mode === 'itemized') {
          const result = await persistItemizedPurchaseLines(
            sb,
            billId,
            parsed.data.bill_date,
            parsed.data.items,
            parsed.data.discount,
            parsed.data.paid
          );
          if (!result.ok) throw new DirectApiError(result.error, result.status);
          const itemizedUpd: Record<string, unknown> = {
            bill_no: parsed.data.bill_no,
            bill_date: parsed.data.bill_date,
            tx_time: parsed.data.tx_time,
            bill_mode: 'itemized',
            subtotal: result.subtotal,
            discount: result.discount,
            total: result.total,
            paid: result.paid,
            notes: parsed.data.notes,
          };
          if (sRes.hasColumn) itemizedUpd.season_id = sRes.seasonId;
          const { data, error } = await sb
            .from('supplier_invoices')
            .update(itemizedUpd)
            .eq('id', billId)
            .select()
            .single();
          if (error) throw new DirectApiError(error.message, 400);
          return { ...data, bill_mode: 'itemized', item_count: result.itemsSaved.length, items: result.itemsSaved } as unknown as T;
        }
        const calc = computePurchaseBillTotals(parsed.data.subtotal, parsed.data.discount, parsed.data.paid);
        const updPayload: Record<string, unknown> = {
          bill_no: parsed.data.bill_no,
          bill_date: parsed.data.bill_date,
          tx_time: parsed.data.tx_time,
          subtotal: calc.subtotal,
          discount: calc.discount,
          total: calc.total,
          paid: calc.paid,
          notes: parsed.data.notes,
        };
        if (sRes.hasColumn) updPayload.season_id = sRes.seasonId;
        let updRes = await sb
          .from('supplier_invoices')
          .update({ ...updPayload, bill_mode: 'amount' })
          .eq('id', billId)
          .select()
          .single();
        if (updRes.error && isMissingRelationOrColumn(updRes.error.message)) {
          updRes = await sb.from('supplier_invoices').update(updPayload).eq('id', billId).select().single();
        }
        if (updRes.error) throw new DirectApiError(updRes.error.message, 400);
        return { ...updRes.data, bill_mode: 'amount', item_count: 0, items: [] } as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const rev = await reversePurchaseBillStock(sb, billId);
        if (!rev.ok) throw new DirectApiError(rev.error, rev.status);
        const { error } = await sb.from('supplier_invoices').delete().eq('id', billId);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    if (upperMethod === 'POST' && pathname === '/api/supplier-payments') {
      const parsed = supplierPaymentSchema.safeParse(body);
      if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
      if (isFutureDate(parsed.data.payment_date)) throw new DirectApiError('Future dates are not allowed', 400);
      const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.payment_date);
      const spPayload: Record<string, unknown> = {
        supplier_id: parsed.data.supplier_id,
        amount: round2(parsed.data.amount),
        mode: parsed.data.mode,
        notes: parsed.data.notes,
        payment_date: parsed.data.payment_date,
        tx_time: parsed.data.tx_time,
      };
      if (sRes.hasColumn) spPayload.season_id = sRes.seasonId;
      const { data, error } = await sb.from('supplier_payments').insert(spPayload).select().single();
      if (error) throw new DirectApiError(error.message, 400);
      return data as unknown as T;
    }

    /* -------- Returns -------- */
    if (pathname === '/api/returns') {
      if (upperMethod === 'GET') {
        const seasonParam = String(query.get('season') || 'all');
        const [rawReturns, invoices, customers, invoiceItems] = await Promise.all([
          fetchAllRows<ReturnRecord>(sb, 'returns', 'return_date', false),
          fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
          fetchAllRows<Customer>(sb, 'customers', 'name', true),
          fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
        ]);
        const returns = filterBySeason(rawReturns, seasonParam);
        const invMap = new Map(invoices.map((i) => [i.id, i]));
        const custMap = new Map(customers.map((c) => [c.id, c]));
        return {
          returns: returns.map((r) => ({
            ...r,
            invoiceNo: (r.invoice_id && invMap.get(r.invoice_id)?.invoice_no) || '-',
            customerName: (r.customer_id && custMap.get(r.customer_id)?.name) || 'Walk-in',
          })),
          returnableInvoices: invoices
            .filter((i) => !i.invoice_no.startsWith('RET-') && !i.invoice_no.startsWith('OLD-'))
            .map((i) => ({
              ...i,
              customerName: (i.customer_id && custMap.get(i.customer_id)?.name) || 'Walk-in',
              items: invoiceItems.filter((it) => it.invoice_id === i.id),
            })),
          summary: {
            count: returns.length,
            totalRefunded: round2(returns.reduce((s, r) => s + Number(r.amount || 0), 0)),
          },
        } as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = returnSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.return_date)) throw new DirectApiError('Future dates are not allowed', 400);
        const { data: invoice } = await sb
          .from('invoices')
          .select('*')
          .eq('id', parsed.data.invoice_id)
          .maybeSingle();
        if (!invoice) throw new DirectApiError('Invoice not found', 404);
        let prod: Product | undefined;
        if (parsed.data.product_id) {
          const { data: pData } = await sb
            .from('products')
            .select('*')
            .eq('id', parsed.data.product_id)
            .maybeSingle();
          prod = (pData as Product) || undefined;
        }
        const baseQty = computeReturnBaseQty(prod, parsed.data.qty, parsed.data.unit);
        const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.return_date);
        const retPayload: Record<string, unknown> = {
          invoice_id: invoice.id,
          customer_id: invoice.customer_id,
          product_id: parsed.data.product_id || null,
          product_name: parsed.data.product_name,
          unit: parsed.data.unit,
          qty: parsed.data.qty,
          base_qty: baseQty,
          amount: round2(parsed.data.amount),
          reason: parsed.data.reason,
          return_date: parsed.data.return_date,
          tx_time: parsed.data.tx_time,
        };
        if (sRes.hasColumn) retPayload.season_id = sRes.seasonId;
        const { data: ret, error } = await sb
          .from('returns')
          .insert(retPayload)
          .select()
          .single();
        if (error) throw new DirectApiError(error.message, 400);
        if (prod) {
          await sb.from('products').update({ stock: Number(prod.stock) + baseQty }).eq('id', prod.id);
        }
        if (invoice.customer_id) {
          const amt = round2(parsed.data.amount);
          const retInvPayload: Record<string, unknown> = {
            invoice_no: `RET-${Date.now().toString().slice(-6)}`,
            customer_id: invoice.customer_id,
            subtotal: -amt,
            discount: 0,
            total: -amt,
            paid: 0,
            due: -amt,
            notes: `Return refund from ${invoice.invoice_no}`,
            invoice_date: parsed.data.return_date,
            tx_time: parsed.data.tx_time,
          };
          if (sRes.hasColumn) retInvPayload.season_id = sRes.seasonId;
          await sb.from('invoices').insert(retInvPayload);
        }
        return ret as unknown as T;
      }
    }

    const retIdMatch = pathname.match(/^\/api\/returns\/([^/]+)$/);
    if (upperMethod === 'DELETE' && retIdMatch) {
      const id = decodeURIComponent(retIdMatch[1]);
      const { data: ret } = await sb.from('returns').select('*').eq('id', id).maybeSingle();
      if (!ret) throw new DirectApiError('Return record not found', 404);
      if (ret.product_id) {
        const { data: prod } = await sb.from('products').select('stock').eq('id', ret.product_id).maybeSingle();
        if (prod) {
          const baseQty = Number(ret.base_qty || ret.qty || 0);
          await sb.from('products').update({ stock: Number(prod.stock) - baseQty }).eq('id', ret.product_id);
        }
      }
      if (ret.customer_id) {
        const { data: invs } = await sb
          .from('invoices')
          .select('*')
          .eq('customer_id', ret.customer_id)
          .like('invoice_no', 'RET-%')
          .order('created_at', { ascending: false });
        const matching = (invs || []).find((i: Invoice) => Math.abs(Number(i.total)) === Number(ret.amount));
        if (matching) await sb.from('invoices').delete().eq('id', matching.id);
      }
      const { error } = await sb.from('returns').delete().eq('id', id);
      if (error) throw new DirectApiError(error.message, 400);
      return { ok: true } as unknown as T;
    }

    /* -------- Expenses -------- */
    if (pathname === '/api/expenses') {
      if (upperMethod === 'GET') {
        const seasonParam = String(query.get('season') || 'all');
        const today = todayStr();
        const from = String(query.get('from') || `${today.slice(0, 7)}-01`);
        const to = String(query.get('to') || today);
        const all = filterBySeason(
          await fetchAllRows<Expense>(sb, 'expenses', 'expense_date', false),
          seasonParam
        );
        return { from, to, ...computeExpensesSummary(all, from, to) } as unknown as T;
      }
      if (upperMethod === 'POST') {
        const parsed = expenseSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        if (isFutureDate(parsed.data.expense_date)) throw new DirectApiError('Future dates are not allowed', 400);
        const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.expense_date);
        const payload: Record<string, unknown> = { ...parsed.data, amount: round2(parsed.data.amount) };
        if (sRes.hasColumn) payload.season_id = sRes.seasonId;
        else delete payload.season_id;
        const { data, error } = await sb.from('expenses').insert(payload).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
    }

    const expIdMatch = pathname.match(/^\/api\/expenses\/([^/]+)$/);
    if (expIdMatch) {
      const id = decodeURIComponent(expIdMatch[1]);
      if (upperMethod === 'PUT') {
        const parsed = expenseSchema.safeParse(body);
        if (!parsed.success) throw new DirectApiError(zodErrorMsg(parsed.error), 400);
        const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.expense_date);
        const payload: Record<string, unknown> = { ...parsed.data, amount: round2(parsed.data.amount) };
        if (sRes.hasColumn) payload.season_id = sRes.seasonId;
        else delete payload.season_id;
        const { data, error } = await sb.from('expenses').update(payload).eq('id', id).select().single();
        if (error) throw new DirectApiError(error.message, 400);
        return data as unknown as T;
      }
      if (upperMethod === 'DELETE') {
        const { error } = await sb.from('expenses').delete().eq('id', id);
        if (error) throw new DirectApiError(error.message, 400);
        return { ok: true } as unknown as T;
      }
    }

    /* -------- Computed Dashboards & Reports -------- */
    if (upperMethod === 'GET' && pathname === '/api/seeds') {
      const seasonParam = String(query.get('season') || 'all');
      const [products, rawInvoices, invoiceItems] = await Promise.all([
        fetchAllRows<Product>(sb, 'products', 'name', true),
        fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
        fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
      ]);
      const invoices = filterBySeason(rawInvoices, seasonParam);
      return computeSeedsDashboard(products, invoices, invoiceItems) as unknown as T;
    }

    if (upperMethod === 'GET' && pathname === '/api/analytics') {
      const seasonParam = String(query.get('season') || 'all');
      const [rawInvoices, rawSupplierInvoices] = await Promise.all([
        fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
        fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices', 'bill_date', false),
      ]);
      return computeAnalyticsData(
        filterBySeason(rawInvoices, seasonParam),
        filterBySeason(rawSupplierInvoices, seasonParam)
      ) as unknown as T;
    }

    if (upperMethod === 'GET' && pathname === '/api/pnl') {
      const seasonParam = String(query.get('season') || 'all');
      const today = todayStr();
      const from = String(query.get('from') || `${today.slice(0, 7)}-01`);
      const to = String(query.get('to') || today);
      const [rawInvoices, invoiceItems, products] = await Promise.all([
        fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
        fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
        fetchAllRows<Product>(sb, 'products', 'name', true),
      ]);
      return computePnL(filterBySeason(rawInvoices, seasonParam), invoiceItems, products, from, to) as unknown as T;
    }

    if (upperMethod === 'GET' && pathname === '/api/margin') {
      const seasonParam = String(query.get('season') || 'all');
      const from = String(query.get('from') || '0000-01-01');
      const to = String(query.get('to') || '9999-12-31');
      const sortBy = String(query.get('sortBy') || 'date-desc') as
        | 'date-desc'
        | 'date'
        | 'margin-desc'
        | 'margin'
        | 'profit-desc'
        | 'revenue-desc';
      const [rawInvoices, invoiceItems, products, customers] = await Promise.all([
        fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
        fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
        fetchAllRows<Product>(sb, 'products', 'name', true),
        fetchAllRows<Customer>(sb, 'customers', 'name', true),
      ]);
      const invoices = filterBySeason(rawInvoices, seasonParam);
      return computeMarginReport({ invoices, invoiceItems, products, customers, from, to, sortBy }) as unknown as T;
    }

    if (upperMethod === 'GET' && pathname === '/api/shop-health') {
      const seasonParam = String(query.get('season') || 'all');
      const preset = String(query.get('preset') || 'all') as DateRangePreset;
      const customFrom = query.get('from') || undefined;
      const customTo = query.get('to') || undefined;
      const includeSupplierDue = query.get('includeSupplierDue') !== 'false';
      const [
        customers,
        products,
        rawInvoices,
        rawReturns,
        suppliers,
        rawSupplierInvoices,
        rawSupplierPayments,
        rawExpenses,
      ] = await Promise.all([
        fetchAllRows<Customer>(sb, 'customers'),
        fetchAllRows<Product>(sb, 'products'),
        fetchAllRows<Invoice>(sb, 'invoices'),
        fetchAllRows<ReturnRecord>(sb, 'returns'),
        fetchAllRows<Supplier>(sb, 'suppliers'),
        fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices'),
        fetchAllRows<SupplierPayment>(sb, 'supplier_payments'),
        fetchAllRows<Expense>(sb, 'expenses'),
      ]);
      return computeShopHealth(
        {
          customers,
          products,
          invoices: filterBySeason(rawInvoices, seasonParam),
          returns: filterBySeason(rawReturns, seasonParam),
          suppliers,
          supplierInvoices: filterBySeason(rawSupplierInvoices, seasonParam),
          supplierPayments: filterBySeason(rawSupplierPayments, seasonParam),
          expenses: filterBySeason(rawExpenses, seasonParam),
        },
        preset,
        customFrom,
        customTo,
        includeSupplierDue
      ) as unknown as T;
    }

    if (upperMethod === 'GET' && pathname === '/api/reports') {
      const seasonParam = String(query.get('season') || 'all');
      const today = todayStr();
      const from = String(query.get('from') || `${today.slice(0, 7)}-01`);
      const to = String(query.get('to') || today);
      const [customers, rawInvoices, rawPayments, suppliers, rawSupplierInvoices] = await Promise.all([
        fetchAllRows<Customer>(sb, 'customers'),
        fetchAllRows<Invoice>(sb, 'invoices'),
        fetchAllRows<Payment>(sb, 'payments'),
        fetchAllRows<Supplier>(sb, 'suppliers'),
        fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices'),
      ]);
      return computeRangeReport(
        {
          customers,
          invoices: filterBySeason(rawInvoices, seasonParam),
          payments: filterBySeason(rawPayments, seasonParam),
          suppliers,
          supplierInvoices: filterBySeason(rawSupplierInvoices, seasonParam),
        },
        from,
        to
      ) as unknown as T;
    }

    /* -------- Backup / Restore / Import -------- */
    if (upperMethod === 'GET' && pathname === '/api/backup') {
      const [
        settings,
        seasonsRes,
        customers,
        products,
        invoices,
        invoice_items,
        payments,
        suppliers,
        supplier_invoices,
        supplier_payments,
        returns,
        expenses,
      ] = await Promise.all([
        fetchSettings(sb),
        fetchSeasonsSafe(sb),
        fetchAllRows(sb, 'customers'),
        fetchAllRows(sb, 'products'),
        fetchAllRows(sb, 'invoices'),
        fetchAllRows(sb, 'invoice_items'),
        fetchAllRows(sb, 'payments'),
        fetchAllRows(sb, 'suppliers'),
        fetchAllRows(sb, 'supplier_invoices'),
        fetchAllRows(sb, 'supplier_payments'),
        fetchAllRows(sb, 'returns'),
        fetchAllRows(sb, 'expenses'),
      ]);
      return {
        version: 3,
        exported_at: new Date().toISOString(),
        settings,
        seasons: seasonsRes.seasons,
        customers,
        products,
        invoices,
        invoice_items,
        payments,
        suppliers,
        supplier_invoices,
        supplier_payments,
        returns,
        expenses,
      } as unknown as T;
    }

    if (upperMethod === 'POST' && pathname === '/api/restore') {
      const warnings: string[] = [];
      const restoredCounts: Record<string, number> = {};
      const droppedFields: Record<string, string[]> = {};
      const CHUNK_SIZE = 500;

      for (const { table, columns } of RESTORE_TABLE_COLUMNS) {
        const rawRows = body[table];
        if (!Array.isArray(rawRows) || rawRows.length === 0) continue;
        const allowed = new Set(columns);
        const dropped = new Set<string>();
        const cleanRows = rawRows
          .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && !Array.isArray(r))
          .map((r) => sanitizeRow(r, allowed, dropped));
        if (dropped.size > 0) droppedFields[table] = Array.from(dropped);
        let inserted = 0;
        for (let i = 0; i < cleanRows.length; i += CHUNK_SIZE) {
          const chunk = cleanRows.slice(i, i + CHUNK_SIZE);
          const { error } = await sb.from(table).insert(chunk);
          if (error) {
            warnings.push(`${table}: ${error.message}`);
            break;
          }
          inserted += chunk.length;
        }
        restoredCounts[table] = inserted;
      }

      if (body.settings && typeof body.settings === 'object' && !Array.isArray(body.settings)) {
        const settingsDropped = new Set<string>();
        const cleanSettings = sanitizeRow(
          body.settings as Record<string, unknown>,
          new Set<string>(RESTORE_SETTINGS_COLUMNS),
          settingsDropped
        );
        if (settingsDropped.size > 0) droppedFields.settings = Array.from(settingsDropped);
        const { error } = await sb
          .from('settings')
          .upsert({ id: 1, ...cleanSettings, updated_at: new Date().toISOString() });
        if (error) warnings.push(`settings: ${error.message}`);
      }

      return { ok: true, warnings, restoredCounts, droppedFields } as unknown as T;
    }

    if (upperMethod === 'POST' && pathname === '/api/import/customers') {
      const rows = Array.isArray(body.customers) ? body.customers : [];
      if (!rows.length) throw new DirectApiError('No customers provided to import', 400);
      const validRows = [];
      for (const r of rows as Record<string, unknown>[]) {
        const parsed = customerSchema.safeParse({
          name: r.name,
          phone: r.phone ? String(r.phone) : '',
          address: r.address ? String(r.address) : '',
          farmer_id: r.farmer_id ? String(r.farmer_id) : '',
          joined_date: r.joined_date || todayStr(),
          tx_time: r.tx_time || '',
        });
        if (parsed.success) validRows.push(parsed.data);
      }
      if (!validRows.length) throw new DirectApiError('No valid customer records found in file', 400);
      const { data, error } = await sb.from('customers').insert(validRows).select();
      if (error) throw new DirectApiError(error.message, 400);
      return { importedCount: (data || []).length } as unknown as T;
    }

    throw new DirectApiError(`Unsupported route: ${upperMethod} ${pathname}`, 404);
  } catch (err) {
    throw mapSupabaseError(err);
  }
}
