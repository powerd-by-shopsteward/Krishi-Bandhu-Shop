import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createAnonClient,
  createAuthedClient,
  fetchAllByEq,
  fetchAllRows,
  isSupabaseConfigured,
} from './server/supabase.ts';
import {
  allocateFifoCost,
  checkStockAvailability,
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
  enrichProduct,
  evaluateCalculatorExpression,
  lineDeductBaseQty,
  round2,
  round4,
} from './server/calculations.ts';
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
} from './server/validation.ts';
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
} from './server/seasonsDb.ts';
import { filterBySeason } from './src/shared/seasons.ts';
import { DEFAULT_SETTINGS, SESSION_MAX_AGE_MS } from './src/shared/constants.ts';
import { isFutureDate, todayStr } from './src/shared/formatters.ts';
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
} from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const AUTH_COOKIE = 'kb_access_token';
const REFRESH_COOKIE = 'kb_refresh_token';
const LOGIN_AT_COOKIE = 'kb_login_at';

interface AuthedRequest extends Request {
  accessToken?: string;
  sb?: SupabaseClient;
  authUser?: { id: string; email: string };
}

function getCookieOpts() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
    path: '/',
  };
}

function getActiveLoginAt(req: Request): number | null {
  const raw = req.cookies?.[LOGIN_AT_COOKIE];
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const loginAt = Number(raw);
  if (!Number.isFinite(loginAt) || loginAt <= 0) return null;
  if (Date.now() - loginAt >= SESSION_MAX_AGE_MS) return null;
  return loginAt;
}

function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string | undefined,
  loginAt: number,
  setLoginAtCookie = false
) {
  const opts = getCookieOpts();
  const remainingMs = Math.max(0, loginAt + SESSION_MAX_AGE_MS - Date.now());
  res.cookie(AUTH_COOKIE, accessToken, {
    ...opts,
    maxAge: Math.min(1000 * 60 * 60, remainingMs),
  });
  if (refreshToken) {
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...opts,
      maxAge: remainingMs,
    });
  }
  if (setLoginAtCookie) {
    res.cookie(LOGIN_AT_COOKIE, String(loginAt), {
      ...opts,
      maxAge: remainingMs,
    });
  }
}

function clearAuthCookies(res: Response) {
  const opts = getCookieOpts();
  res.clearCookie(AUTH_COOKIE, opts);
  res.clearCookie(REFRESH_COOKIE, opts);
  res.clearCookie(LOGIN_AT_COOKIE, opts);
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[AUTH_COOKIE];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

function verifyMutationCsrf(req: Request): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return true;
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with'] === 'fetch') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isSupabaseConfigured()) {
    res.status(503).json({
      error: 'Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY to your environment.',
      code: 'SUPABASE_NOT_CONFIGURED',
    });
    return;
  }
  if (!verifyMutationCsrf(req)) {
    res.status(403).json({ error: 'Invalid request origin' });
    return;
  }

  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  let token = extractToken(req);
  const refreshToken = typeof req.cookies?.[REFRESH_COOKIE] === 'string' ? req.cookies[REFRESH_COOKIE] : null;
  const loginAt = hasBearer ? Date.now() : getActiveLoginAt(req);

  if (!token && !refreshToken) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (!hasBearer && !loginAt) {
    clearAuthCookies(res);
    res.status(401).json({
      error: 'Session expired after 72 hours. Please sign in again.',
      code: 'SESSION_EXPIRED',
    });
    return;
  }

  try {
    const anon = createAnonClient();
    if (token) {
      const { data, error } = await anon.auth.getUser(token);
      if (!error && data?.user) {
        req.accessToken = token;
        req.sb = createAuthedClient(token);
        req.authUser = { id: data.user.id, email: data.user.email || '' };
        next();
        return;
      }
    }

    if (refreshToken && loginAt) {
      const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
      if (!error && data.session && data.user) {
        token = data.session.access_token;
        setAuthCookies(res, token, data.session.refresh_token, loginAt);
        req.accessToken = token;
        req.sb = createAuthedClient(token);
        req.authUser = { id: data.user.id, email: data.user.email || '' };
        next();
        return;
      }
    }

    clearAuthCookies(res);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
  } catch (err) {
    console.error('Auth verification error:', (err as Error).message);
    res.status(401).json({ error: 'Unable to verify session' });
  }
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

function zodErrorMsg(err: { issues: { message: string }[] }): string {
  return err.issues.map((i) => i.message).join(', ');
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
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.get_shared_customer_data(text) to anon, authenticated;`;

function isMissingRelationOrColumn(message: string): boolean {
  return /relation .* does not exist|column .* does not exist|Could not find the .* (column|table)/i.test(
    message
  );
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
    const finalPriceBase =
      Number(p.price_base || 0) > 0 ? round4(Number(p.price_base)) : sellPair.costBase;
    const finalPricePack =
      Number(p.price_pack || 0) > 0 ? round4(Number(p.price_pack)) : sellPair.costPack;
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
    if (isMissingRelationOrColumn(batchRes.error.message)) {
      return { ok: true };
    }
    return { ok: false, status: 400, error: batchRes.error.message };
  }
  const batches = (batchRes.data || []) as ProductBatch[];
  if (batches.length === 0) return { ok: true };

  // Safety check: refuse to alter/delete a purchase bill if any stock from its batches was already sold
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

  // Sync product.cost to next oldest remaining batch if any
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

function handleError(res: Response, err: unknown) {
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  console.error('API Error:', message);
  if (/permission denied for table|permission denied for schema/i.test(message)) {
    res.status(403).json({
      error: `${message}. Run the updated supabase/schema.sql (or the GRANT fix SQL) in your Supabase SQL Editor.`,
      code: 'SUPABASE_PERMISSION_DENIED',
    });
    return;
  }
  res.status(500).json({ error: message });
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '6mb' }));
app.use(cookieParser());

/* ==================== PUBLIC ROUTES ==================== */

app.get('/api/schema/grants', (_req, res) => {
  res.type('text/plain').send(PERMISSIONS_FIX_SQL);
});

app.get('/api/schema/seasons', (_req, res) => {
  try {
    const localPath = path.resolve(__dirname, 'supabase', 'seasons_migration.sql');
    const cwdPath = path.resolve(process.cwd(), 'supabase', 'seasons_migration.sql');
    const sqlPath = fs.existsSync(localPath) ? localPath : cwdPath;
    if (!fs.existsSync(sqlPath)) {
      res.status(404).json({ error: 'Seasons migration file not found' });
      return;
    }
    res.type('text/plain').send(fs.readFileSync(sqlPath, 'utf8'));
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/schema', (_req, res) => {
  try {
    const localPath = path.resolve(__dirname, 'supabase', 'schema.sql');
    const cwdPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
    const schemaPath = fs.existsSync(localPath) ? localPath : cwdPath;
    if (!fs.existsSync(schemaPath)) {
      res.status(404).json({ error: 'Schema file not found' });
      return;
    }
    res.type('text/plain').send(fs.readFileSync(schemaPath, 'utf8'));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/calculator/eval', (req, res) => {
  const expr = typeof req.body?.expression === 'string' ? req.body.expression : '';
  try {
    const value = evaluateCalculatorExpression(expr);
    res.json({ result: String(value) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/auth/status', async (req, res) => {
  if (!isSupabaseConfigured()) {
    res.json({
      configured: false,
      authenticated: false,
      user: null,
      message: 'Supabase URL and anon key are currently set to placeholders.',
    });
    return;
  }

  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const token = extractToken(req);
  const refreshToken = typeof req.cookies?.[REFRESH_COOKIE] === 'string' ? req.cookies[REFRESH_COOKIE] : null;
  if (!token && !refreshToken) {
    res.json({ configured: true, authenticated: false, user: null });
    return;
  }

  const loginAt = hasBearer ? Date.now() : getActiveLoginAt(req);
  if (!hasBearer && !loginAt) {
    clearAuthCookies(res);
    res.json({ configured: true, authenticated: false, user: null });
    return;
  }

  try {
    const anon = createAnonClient();
    if (token) {
      const { data, error } = await anon.auth.getUser(token);
      if (!error && data?.user) {
        res.json({
          configured: true,
          authenticated: true,
          user: { id: data.user.id, email: data.user.email || '' },
          loginAt: hasBearer ? null : loginAt,
          expiresAt: hasBearer || !loginAt ? null : loginAt + SESSION_MAX_AGE_MS,
        });
        return;
      }
    }
    if (refreshToken && loginAt) {
      const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
      if (!error && data.session && data.user) {
        setAuthCookies(res, data.session.access_token, data.session.refresh_token, loginAt);
        res.json({
          configured: true,
          authenticated: true,
          user: { id: data.user.id, email: data.user.email || '' },
          loginAt,
          expiresAt: loginAt + SESSION_MAX_AGE_MS,
        });
        return;
      }
    }
    clearAuthCookies(res);
    res.json({ configured: true, authenticated: false, user: null });
  } catch {
    res.json({ configured: true, authenticated: false, user: null });
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (!isSupabaseConfigured()) {
    res.status(503).json({
      error:
        'Supabase is not configured yet. Please add your real SUPABASE_URL and SUPABASE_ANON_KEY environment variables and run supabase/schema.sql.',
      code: 'SUPABASE_NOT_CONFIGURED',
    });
    return;
  }
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const anon = createAnonClient();
    const { data, error } = await anon.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    if (error || !data.session || !data.user) {
      res.status(401).json({ error: error?.message || 'Invalid email or password' });
      return;
    }
    const loginAt = Date.now();
    setAuthCookies(res, data.session.access_token, data.session.refresh_token, loginAt, true);
    res.json({
      user: { id: data.user.id, email: data.user.email || '' },
      loginAt,
      expiresAt: loginAt + SESSION_MAX_AGE_MS,
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/logout', async (_req, res) => {
  clearAuthCookies(res);
  res.json({ ok: true });
});

app.get('/api/portal/:token', async (req, res) => {
  if (!isSupabaseConfigured()) {
    res.status(503).json({ error: 'Supabase is not configured yet.' });
    return;
  }
  const token = String(req.params.token || '').trim();
  if (!token || token.length < 4 || token.length > 128) {
    res.status(400).json({ error: 'Invalid share link' });
    return;
  }
  try {
    const anon = createAnonClient();
    const { data, error } = await anon.rpc('get_shared_customer_data', { t: token });
    if (error || !data) {
      res.status(404).json({ error: 'Customer portal link not found' });
      return;
    }
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

/* ==================== PROTECTED ROUTES ==================== */

app.get('/api/settings', requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await fetchSettings(req.sb!));
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/settings', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const payload = { id: 1, ...parsed.data, updated_at: new Date().toISOString() };
    const { data, error } = await req.sb!.from('settings').upsert(payload).select().single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Seasons -------- */
app.get('/api/seasons', requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await fetchSeasonsSafe(req.sb!));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/seasons', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = seasonSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const sb = req.sb!;
    const { seasons, configured } = await fetchSeasonsSafe(sb);
    if (!configured) {
      res.status(400).json({
        error: 'Seasons table is not set up yet. Run the Seasons SQL migration in Supabase.',
        code: 'SEASONS_NOT_CONFIGURED',
      });
      return;
    }
    if (parsed.data.status !== 'ended') {
      for (const prev of seasons.filter((s) => s.status === 'active')) {
        await sb
          .from('seasons')
          .update({ status: 'ended', ended_at: prev.ended_at || parsed.data.started_at || todayStr() })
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
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    if (req.body?.recalcByDate) await recalcSeasonsByDateRange(sb);
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/seasons/recalc', requireAuth, async (req: AuthedRequest, res) => {
  try {
    res.json(await recalcSeasonsByDateRange(req.sb!));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/seasons/assign', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const table = String(req.body?.table || '') as SeasonTxTable;
    const id = String(req.body?.id || '');
    const seasonId = req.body?.season_id ? String(req.body.season_id) : null;
    if (!SEASON_TX_TABLES.some((t) => t.table === table) || !id) {
      res.status(400).json({ error: 'Invalid record reference' });
      return;
    }
    await reassignSingleRecordSeason(req.sb!, table, id, seasonId);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/seasons/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = seasonSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const sb = req.sb!;
    const id = String(req.params.id);
    const { seasons, configured } = await fetchSeasonsSafe(sb);
    if (!configured) {
      res.status(400).json({ error: 'Seasons table is not set up yet.' });
      return;
    }
    const existing = seasons.find((s) => s.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Season not found' });
      return;
    }
    const nextStatus = parsed.data.status || existing.status;
    if (nextStatus === 'active') {
      for (const prev of seasons.filter((s) => s.status === 'active' && s.id !== id)) {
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
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    const datesChanged =
      existing.started_at !== parsed.data.started_at ||
      (existing.ended_at || null) !== (parsed.data.ended_at || null);
    let recalcUpdated = 0;
    if (datesChanged || req.body?.recalcByDate) {
      recalcUpdated = (await recalcSeasonsByDateRange(sb)).updated;
    }
    res.json({ ...data, recalcUpdated });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/seasons/:id/renumber', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const result = await renumberSeasonInvoices(req.sb!, String(req.params.id));
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/seasons/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const id = String(req.params.id);
    const count = await countSeasonRecords(req.sb!, id);
    if (count > 0) {
      res.status(400).json({
        error: `Cannot delete season with ${count} linked records. Reassign them first.`,
      });
      return;
    }
    const { error } = await req.sb!.from('seasons').delete().eq('id', id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/dashboard', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const sb = req.sb!;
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
    const summary = computeDashboardSummary({
      customers,
      products,
      invoices: filterBySeason(rawInvoices, seasonParam),
      suppliers,
      supplierInvoices: filterBySeason(rawSupplierInvoices, seasonParam),
      supplierPayments: filterBySeason(rawSupplierPayments, seasonParam),
      season: selectedSeasonObj,
    });
    const allTimeSup = computeDashboardSummary({
      customers,
      products,
      invoices: rawInvoices,
      suppliers,
      supplierInvoices: rawSupplierInvoices,
      supplierPayments: rawSupplierPayments,
    });
    res.json({
      ...summary,
      supplierDue: allTimeSup.supplierDue,
      suppliersWithDue: allTimeSup.suppliersWithDue,
      suppliersDueList: allTimeSup.suppliersDueList,
    });
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Customers -------- */
app.get('/api/customers', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const customers = await fetchAllRows<Customer>(req.sb!, 'customers', 'created_at', false);
    const totalBought = round2(customers.reduce((s, c) => s + Number(c.total_bought || 0), 0));
    const totalPaid = round2(customers.reduce((s, c) => s + Number(c.total_paid || 0), 0));
    const totalDue = round2(customers.reduce((s, c) => s + Number(c.due || 0), 0));
    res.json({ customers, summary: { count: customers.length, totalBought, totalPaid, totalDue } });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/customers/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const id = req.params.id;
    const { data: customer, error } = await sb.from('customers').select('*').eq('id', id).maybeSingle();
    if (error || !customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    const [invoices, payments] = await Promise.all([
      fetchAllByEq<Invoice>(sb, 'invoices', 'customer_id', id, 'invoice_date', false),
      fetchAllByEq<Payment>(sb, 'payments', 'customer_id', id, 'payment_date', false),
    ]);
    const statement = computeCustomerStatement(invoices, payments);
    res.json({ customer, invoices, payments, statement });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/customers', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.joined_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    let { data, error } = await req.sb!.from('customers').insert(parsed.data).select().single();
    if (error && /farmer_id/i.test(error.message)) {
      if (parsed.data.farmer_id) {
        res.status(400).json({
          error:
            "Your database needs the Farmer ID column first. Run: ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS farmer_id text DEFAULT ''; in Supabase SQL Editor.",
        });
        return;
      }
      const { farmer_id: _omit, ...withoutFarmer } = parsed.data;
      void _omit;
      ({ data, error } = await req.sb!.from('customers').insert(withoutFarmer).select().single());
    }
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/customers/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.joined_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    let { data, error } = await req
      .sb!.from('customers')
      .update(parsed.data)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error && /farmer_id/i.test(error.message)) {
      if (parsed.data.farmer_id) {
        res.status(400).json({
          error:
            "Your database needs the Farmer ID column first. Run: ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS farmer_id text DEFAULT ''; in Supabase SQL Editor.",
        });
        return;
      }
      const { farmer_id: _omit, ...withoutFarmer } = parsed.data;
      void _omit;
      ({ data, error } = await req
        .sb!.from('customers')
        .update(withoutFarmer)
        .eq('id', req.params.id)
        .select()
        .single());
    }
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/customers/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { error } = await req.sb!.from('customers').delete().eq('id', req.params.id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/customers/:id/old-due', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = oldDueSchema.safeParse({ ...req.body, customer_id: req.params.id });
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.invoice_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const amt = round2(parsed.data.amount);
    const sRes = await resolveSeasonIdForTx(req.sb!, parsed.data.season_id, parsed.data.invoice_date);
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
    const { data, error } = await req
      .sb!.from('invoices')
      .insert(oldDuePayload)
      .select()
      .single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Payments -------- */
app.post('/api/payments', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.payment_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const sRes = await resolveSeasonIdForTx(req.sb!, parsed.data.season_id, parsed.data.payment_date);
    const payPayload: Record<string, unknown> = {
      customer_id: parsed.data.customer_id,
      amount: round2(parsed.data.amount),
      mode: parsed.data.mode,
      notes: parsed.data.notes,
      payment_date: parsed.data.payment_date,
      tx_time: parsed.data.tx_time,
    };
    if (sRes.hasColumn) payPayload.season_id = sRes.seasonId;
    const { data, error } = await req.sb!.from('payments').insert(payPayload).select().single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/payments/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.payment_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const sRes = await resolveSeasonIdForTx(req.sb!, parsed.data.season_id, parsed.data.payment_date);
    const payUpd: Record<string, unknown> = {
      amount: round2(parsed.data.amount),
      mode: parsed.data.mode,
      notes: parsed.data.notes,
      payment_date: parsed.data.payment_date,
      tx_time: parsed.data.tx_time,
    };
    if (sRes.hasColumn) payUpd.season_id = sRes.seasonId;
    const { data, error } = await req
      .sb!.from('payments')
      .update(payUpd)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/payments/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { error } = await req.sb!.from('payments').delete().eq('id', req.params.id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Products -------- */
app.get('/api/products', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const raw = await fetchAllRows<Product>(req.sb!, 'products', 'name', true);
    res.json(computeInventorySummary(raw));
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/calc-dual-cost', requireAuth, (req: AuthedRequest, res) => {
  try {
    const packSize = Number(req.body?.pack_size || 1);
    const costPack = req.body?.cost_pack !== undefined ? Number(req.body.cost_pack) : undefined;
    const costBase = req.body?.cost_base !== undefined ? Number(req.body.cost_base) : undefined;
    res.json(computeDualUnitCost({ packSize, costPack, costBase }));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/products/:id/batches', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const { data, error } = await sb
      .from('product_batches')
      .select('*')
      .eq('product_id', req.params.id)
      .order('received_date', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) {
      if (isMissingRelationOrColumn(error.message)) {
        res.json({ batches: [], needsMigration: true });
        return;
      }
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ batches: (data || []) as ProductBatch[], needsMigration: false });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const p = parsed.data;
    const sb = req.sb!;
    const payload = buildProductDbPayload(p);

    // Duplicate detection (matches original app logic)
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

    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }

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

    res.status(duplicate ? 200 : 201).json({
      product: enrichProduct(saved),
      updatedExisting: Boolean(duplicate),
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/products/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const payload = buildProductDbPayload(parsed.data);
    const { data, error } = await req
      .sb!.from('products')
      .update(payload)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ product: enrichProduct(data as Product) });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/products/:id/restock', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = restockSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const sb = req.sb!;
    const { data: product, error } = await sb
      .from('products')
      .select('*')
      .eq('id', req.params.id)
      .single();
    if (error || !product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    const { addedBaseQty, newStock } = computeRestockNewStock({
      product: product as Product,
      qty: parsed.data.qty,
      addType: parsed.data.add_type,
    });
    const { data: updated, error: updErr } = await sb
      .from('products')
      .update({ stock: newStock })
      .eq('id', req.params.id)
      .select()
      .single();
    if (updErr) {
      res.status(400).json({ error: updErr.message });
      return;
    }
    await tryInsertProductBatch(sb, {
      product_id: String(req.params.id),
      source: 'restock',
      received_date: todayStr(),
      unit_cost: Number((product as Product).cost || 0),
      qty_received: addedBaseQty,
      qty_remaining: addedBaseQty,
      notes: 'Manual restock',
    });
    res.json({ product: enrichProduct(updated as Product), addedBaseQty });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/products/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { error } = await req.sb!.from('products').delete().eq('id', req.params.id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Invoices -------- */
app.post('/api/invoices/preview', requireAuth, (req: AuthedRequest, res) => {
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  const discount = Number(req.body?.discount || 0);
  const paid = Number(req.body?.paid || 0);
  res.json(computeInvoiceTotals(lines, discount, paid));
});

app.get('/api/invoices', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const sb = req.sb!;
    const [rawInvoices, customers] = await Promise.all([
      fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
      fetchAllRows<Customer>(sb, 'customers', 'name', true),
    ]);
    const invoices = filterBySeason(rawInvoices, seasonParam);
    const totalSales = round2(invoices.reduce((s, i) => s + Number(i.total || 0), 0));
    const totalPaid = round2(invoices.reduce((s, i) => s + Number(i.paid || 0), 0));
    const totalDue = round2(invoices.reduce((s, i) => s + Number(i.due || 0), 0));
    const custMap = new Map(customers.map((c) => [c.id, c]));
    res.json({
      invoices: invoices.map((i) => ({
        ...i,
        customerName: (i.customer_id && custMap.get(i.customer_id)?.name) || 'Walk-in',
        customerPhone: (i.customer_id && custMap.get(i.customer_id)?.phone) || '',
      })),
      summary: { count: invoices.length, totalSales, totalPaid, totalDue },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/invoices/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const { data: invoice, error } = await sb
      .from('invoices')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error || !invoice) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    const [{ data: items }, custRes] = await Promise.all([
      sb.from('invoice_items').select('*').eq('invoice_id', invoice.id),
      invoice.customer_id
        ? sb.from('customers').select('*').eq('id', invoice.customer_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    res.json({ invoice, items: items || [], customer: custRes.data || null });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/invoices', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = createInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.invoice_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }

  try {
    const sb = req.sb!;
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
      res.status(400).json({
        error: `Not enough stock for ${stockCheck.productName}: need ${stockCheck.need} ${stockCheck.unit}, available ${stockCheck.available} ${stockCheck.unit}`,
      });
      return;
    }

    const totals = computeInvoiceTotals(normalizedLines, parsed.data.discount, parsed.data.paid);
    const sRes = await resolveSeasonIdForTx(sb, parsed.data.season_id, parsed.data.invoice_date);
    const invoiceNo = computeNextInvoiceNo(existingInvoices, sRes.season, parsed.data.invoice_date);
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
    if (sRes.hasColumn) invPayload.season_id = sRes.seasonId;
    const { data: createdInv, error: invErr } = await sb
      .from('invoices')
      .insert(invPayload)
      .select()
      .single();

    if (invErr || !createdInv) {
      res.status(400).json({ error: invErr?.message || 'Could not create invoice' });
      return;
    }

    const fifoPlans: {
      lineIdx: number;
      productId: string | null;
      ded: number;
      costBasis: number;
      cogsTotal: number;
      allocations: BatchAllocation[];
      batchUpdates: { id: string; qty_remaining: number }[];
      nextActiveUnitCost: number | null;
    }[] = [];

    for (let idx = 0; idx < normalizedLines.length; idx++) {
      const l = normalizedLines[idx];
      const ded = lineDeductBaseQty(l);
      if (!l.product_id) {
        fifoPlans.push({
          lineIdx: idx,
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
      const fifo = allocateFifoCost({
        batches,
        qtyNeeded: ded,
        fallbackUnitCost: fallbackCost,
      });
      fifoPlans.push({
        lineIdx: idx,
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
      res.status(400).json({ error: `Items could not be saved: ${itemsErr.message}` });
      return;
    }

    for (const plan of fifoPlans) {
      if (!plan.productId) continue;
      for (const upd of plan.batchUpdates) {
        await sb
          .from('product_batches')
          .update({ qty_remaining: upd.qty_remaining })
          .eq('id', upd.id);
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
        if (plan.nextActiveUnitCost !== null) {
          updateObj.cost = round4(plan.nextActiveUnitCost);
        }
        await sb.from('products').update(updateObj).eq('id', plan.productId);
      }
    }

    res.status(201).json({ invoice: createdInv, items: itemRowsWithFifo });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/invoices/:id/number', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const result = await updateInvoiceNumber(
      req.sb!,
      String(req.params.id),
      String(req.body?.invoice_no || '')
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update invoice number' });
  }
});

app.delete('/api/invoices/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const id = req.params.id;
    const { data: freshItems, error: fetchErr } = await sb
      .from('invoice_items')
      .select('*')
      .eq('invoice_id', id);
    if (fetchErr) {
      res.status(400).json({ error: `Cannot fetch items: ${fetchErr.message}` });
      return;
    }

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
      // Restore FIFO batches that were consumed by this invoice line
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
      res.status(409).json({
        error: `Stock restore failed for: ${failures.join(', ')}. Invoice was not deleted.`,
      });
      return;
    }

    const { error: delErr } = await sb.from('invoices').delete().eq('id', id);
    if (delErr) {
      res.status(400).json({ error: delErr.message });
      return;
    }
    res.json({ ok: true, restored });
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Suppliers & Purchases -------- */
app.get('/api/suppliers', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const [suppliers, bills, payments] = await Promise.all([
      fetchAllRows<Supplier>(sb, 'suppliers', 'name', true),
      fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices', 'bill_date', false),
      fetchAllRows<SupplierPayment>(sb, 'supplier_payments', 'payment_date', false),
    ]);
    const list = suppliers.map((s) => ({
      ...s,
      totals: computeSupplierTotals(s, bills, payments),
    }));
    const summary = {
      count: list.length,
      totalPurchase: round2(list.reduce((sum, s) => sum + s.totals.total_purchase, 0)),
      totalPaid: round2(list.reduce((sum, s) => sum + s.totals.total_paid, 0)),
      totalDue: round2(list.reduce((sum, s) => sum + s.totals.total_due, 0)),
    };
    res.json({ suppliers: list, summary });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/suppliers/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const id = req.params.id;
    const { data: supplier, error } = await sb.from('suppliers').select('*').eq('id', id).maybeSingle();
    if (error || !supplier) {
      res.status(404).json({ error: 'Supplier not found' });
      return;
    }
    const [rawBills, payments] = await Promise.all([
      fetchAllByEq<SupplierInvoice>(sb, 'supplier_invoices', 'supplier_id', id, 'bill_date', false),
      fetchAllByEq<SupplierPayment>(sb, 'supplier_payments', 'supplier_id', id, 'payment_date', false),
    ]);

    // Attach itemized lines when supplier_invoice_items table exists
    const itemsByBill = new Map<string, SupplierInvoiceItem[]>();
    if (rawBills.length > 0) {
      const billIds = rawBills.map((b) => b.id);
      const itemsRes = await sb
        .from('supplier_invoice_items')
        .select('*')
        .in('supplier_invoice_id', billIds);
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
    const totals = computeSupplierTotals(supplier as Supplier, bills, payments);
    res.json({ supplier, totals, bills, payments });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/suppliers', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = supplierSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const { data, error } = await req.sb!.from('suppliers').insert(parsed.data).select().single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/suppliers/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = supplierSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const { data, error } = await req
      .sb!.from('suppliers')
      .update(parsed.data)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/suppliers/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { error } = await req.sb!.from('suppliers').delete().eq('id', req.params.id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/purchases', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const sb = req.sb!;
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
    const due = Math.max(0, round2(total - paid));
    res.json({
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
      summary: { total, paid, due, count: bills.length },
    });
  } catch (err) {
    handleError(res, err);
  }
});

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
      // Create product with stock: 0; the purchase bill batch adds the exact purchased qty once
      const npPayload = buildProductDbPayload({ ...npParsed.data, stock: 0 });
      const { data: created, error: npErr } = await sb
        .from('products')
        .insert(npPayload)
        .select()
        .single();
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
      notes: `Purchase bill`,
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

app.post('/api/purchases', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = supplierInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.bill_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const sb = req.sb!;
    const mode = parsed.data.bill_mode || 'amount';
    if (mode === 'itemized' && (!parsed.data.items || parsed.data.items.length === 0)) {
      res.status(400).json({ error: 'Add at least one product line for an itemized bill' });
      return;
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
        res.status(400).json({
          error:
            'Itemized purchase columns/tables are missing in Supabase. Please run the updated supabase/schema.sql in your Supabase SQL Editor first.',
        });
        return;
      }
      createRes = await sb.from('supplier_invoices').insert(baseRow).select().single();
    }
    if (createRes.error || !createRes.data) {
      res.status(400).json({ error: createRes.error?.message || 'Could not save bill' });
      return;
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
        res.status(result.status).json({ error: result.error });
        return;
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
      res.status(201).json({
        ...(updatedBill || createdBill),
        bill_mode: 'itemized',
        item_count: result.itemsSaved.length,
        items: result.itemsSaved,
      });
      return;
    }

    res.status(201).json({ ...createdBill, bill_mode: 'amount', item_count: 0, items: [] });
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/purchases/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = supplierInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const sb = req.sb!;
    const billId = String(req.params.id);
    const mode = parsed.data.bill_mode || 'amount';
    if (mode === 'itemized' && (!parsed.data.items || parsed.data.items.length === 0)) {
      res.status(400).json({ error: 'Add at least one product line for an itemized bill' });
      return;
    }

    // Safely reverse previous itemized stock/batches before applying new values
    const rev = await reversePurchaseBillStock(sb, billId);
    if (!rev.ok) {
      res.status(rev.status).json({ error: rev.error });
      return;
    }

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
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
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
      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.json({ ...data, bill_mode: 'itemized', item_count: result.itemsSaved.length, items: result.itemsSaved });
      return;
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
    if (updRes.error) {
      res.status(400).json({ error: updRes.error.message });
      return;
    }
    res.json({ ...updRes.data, bill_mode: 'amount', item_count: 0, items: [] });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/purchases/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const billId = String(req.params.id);
    const rev = await reversePurchaseBillStock(sb, billId);
    if (!rev.ok) {
      res.status(rev.status).json({ error: rev.error });
      return;
    }
    const { error } = await sb.from('supplier_invoices').delete().eq('id', billId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/supplier-payments', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = supplierPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.payment_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const sRes = await resolveSeasonIdForTx(req.sb!, parsed.data.season_id, parsed.data.payment_date);
    const spPayload: Record<string, unknown> = {
      supplier_id: parsed.data.supplier_id,
      amount: round2(parsed.data.amount),
      mode: parsed.data.mode,
      notes: parsed.data.notes,
      payment_date: parsed.data.payment_date,
      tx_time: parsed.data.tx_time,
    };
    if (sRes.hasColumn) spPayload.season_id = sRes.seasonId;
    const { data, error } = await req.sb!.from('supplier_payments').insert(spPayload).select().single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Returns -------- */
app.get('/api/returns', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const sb = req.sb!;
    const [rawReturns, invoices, customers, invoiceItems] = await Promise.all([
      fetchAllRows<ReturnRecord>(sb, 'returns', 'return_date', false),
      fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
      fetchAllRows<Customer>(sb, 'customers', 'name', true),
      fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
    ]);
    const returns = filterBySeason(rawReturns, seasonParam);
    const invMap = new Map(invoices.map((i) => [i.id, i]));
    const custMap = new Map(customers.map((c) => [c.id, c]));
    const returnableInvoices = invoices
      .filter((i) => !i.invoice_no.startsWith('RET-') && !i.invoice_no.startsWith('OLD-'))
      .map((i) => ({
        ...i,
        customerName: (i.customer_id && custMap.get(i.customer_id)?.name) || 'Walk-in',
        items: invoiceItems.filter((it) => it.invoice_id === i.id),
      }));
    const totalRefunded = round2(returns.reduce((s, r) => s + Number(r.amount || 0), 0));
    res.json({
      returns: returns.map((r) => ({
        ...r,
        invoiceNo: (r.invoice_id && invMap.get(r.invoice_id)?.invoice_no) || '-',
        customerName: (r.customer_id && custMap.get(r.customer_id)?.name) || 'Walk-in',
      })),
      returnableInvoices,
      summary: { count: returns.length, totalRefunded },
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/returns', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.return_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const sb = req.sb!;
    const { data: invoice } = await sb
      .from('invoices')
      .select('*')
      .eq('id', parsed.data.invoice_id)
      .maybeSingle();
    if (!invoice) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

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

    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }

    if (prod) {
      await sb
        .from('products')
        .update({ stock: Number(prod.stock) + baseQty })
        .eq('id', prod.id);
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

    res.status(201).json(ret);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/returns/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const { data: ret } = await sb.from('returns').select('*').eq('id', req.params.id).maybeSingle();
    if (!ret) {
      res.status(404).json({ error: 'Return record not found' });
      return;
    }

    if (ret.product_id) {
      const { data: prod } = await sb
        .from('products')
        .select('stock')
        .eq('id', ret.product_id)
        .maybeSingle();
      if (prod) {
        const baseQty = Number(ret.base_qty || ret.qty || 0);
        await sb
          .from('products')
          .update({ stock: Number(prod.stock) - baseQty })
          .eq('id', ret.product_id);
      }
    }

    if (ret.customer_id) {
      const { data: invs } = await sb
        .from('invoices')
        .select('*')
        .eq('customer_id', ret.customer_id)
        .like('invoice_no', 'RET-%')
        .order('created_at', { ascending: false });
      const matching = (invs || []).find(
        (i: Invoice) => Math.abs(Number(i.total)) === Number(ret.amount)
      );
      if (matching) {
        await sb.from('invoices').delete().eq('id', matching.id);
      }
    }

    const { error } = await sb.from('returns').delete().eq('id', req.params.id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Expenses -------- */
app.get('/api/expenses', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const today = todayStr();
    const from = String(req.query.from || `${today.slice(0, 7)}-01`);
    const to = String(req.query.to || today);
    const all = filterBySeason(
      await fetchAllRows<Expense>(req.sb!, 'expenses', 'expense_date', false),
      seasonParam
    );
    res.json({ from, to, ...computeExpensesSummary(all, from, to) });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/expenses', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  if (isFutureDate(parsed.data.expense_date)) {
    res.status(400).json({ error: 'Future dates are not allowed' });
    return;
  }
  try {
    const sRes = await resolveSeasonIdForTx(req.sb!, parsed.data.season_id, parsed.data.expense_date);
    const payload: Record<string, unknown> = { ...parsed.data, amount: round2(parsed.data.amount) };
    if (sRes.hasColumn) payload.season_id = sRes.seasonId;
    else delete payload.season_id;
    const { data, error } = await req.sb!.from('expenses').insert(payload).select().single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.put('/api/expenses/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: zodErrorMsg(parsed.error) });
    return;
  }
  try {
    const sRes = await resolveSeasonIdForTx(req.sb!, parsed.data.season_id, parsed.data.expense_date);
    const payload: Record<string, unknown> = { ...parsed.data, amount: round2(parsed.data.amount) };
    if (sRes.hasColumn) payload.season_id = sRes.seasonId;
    else delete payload.season_id;
    const { data, error } = await req.sb!.from('expenses').update(payload).eq('id', req.params.id).select().single();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/expenses/:id', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { error } = await req.sb!.from('expenses').delete().eq('id', req.params.id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Computed Dashboards & Reports -------- */
app.get('/api/seeds', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const sb = req.sb!;
    const [products, rawInvoices, invoiceItems] = await Promise.all([
      fetchAllRows<Product>(sb, 'products', 'name', true),
      fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
      fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
    ]);
    res.json(computeSeedsDashboard(products, filterBySeason(rawInvoices, seasonParam), invoiceItems));
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/analytics', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const sb = req.sb!;
    const [rawInvoices, rawSupplierInvoices] = await Promise.all([
      fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
      fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices', 'bill_date', false),
    ]);
    res.json(
      computeAnalyticsData(
        filterBySeason(rawInvoices, seasonParam),
        filterBySeason(rawSupplierInvoices, seasonParam)
      )
    );
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/pnl', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const today = todayStr();
    const from = String(req.query.from || `${today.slice(0, 7)}-01`);
    const to = String(req.query.to || today);
    const sb = req.sb!;
    const [rawInvoices, invoiceItems, products] = await Promise.all([
      fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
      fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
      fetchAllRows<Product>(sb, 'products', 'name', true),
    ]);
    res.json(computePnL(filterBySeason(rawInvoices, seasonParam), invoiceItems, products, from, to));
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/margin', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const from = String(req.query.from || '0000-01-01');
    const to = String(req.query.to || '9999-12-31');
    const sortBy = String(req.query.sortBy || 'date-desc') as
      | 'date-desc'
      | 'date'
      | 'margin-desc'
      | 'margin'
      | 'profit-desc'
      | 'revenue-desc';
    const sb = req.sb!;
    const [rawInvoices, invoiceItems, products, customers] = await Promise.all([
      fetchAllRows<Invoice>(sb, 'invoices', 'invoice_date', false),
      fetchAllRows<InvoiceItem>(sb, 'invoice_items'),
      fetchAllRows<Product>(sb, 'products', 'name', true),
      fetchAllRows<Customer>(sb, 'customers', 'name', true),
    ]);
    res.json(
      computeMarginReport({
        invoices: filterBySeason(rawInvoices, seasonParam),
        invoiceItems,
        products,
        customers,
        from,
        to,
        sortBy,
      })
    );
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/shop-health', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const preset = String(req.query.preset || 'all') as DateRangePreset;
    const customFrom = req.query.from ? String(req.query.from) : undefined;
    const customTo = req.query.to ? String(req.query.to) : undefined;
    const includeSupplierDue = req.query.includeSupplierDue !== 'false';
    const sb = req.sb!;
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
    res.json(
      computeShopHealth(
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
      )
    );
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/reports', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const seasonParam = String(req.query.season || 'all');
    const today = todayStr();
    const from = String(req.query.from || `${today.slice(0, 7)}-01`);
    const to = String(req.query.to || today);
    const sb = req.sb!;
    const [customers, rawInvoices, rawPayments, suppliers, rawSupplierInvoices] = await Promise.all([
      fetchAllRows<Customer>(sb, 'customers'),
      fetchAllRows<Invoice>(sb, 'invoices'),
      fetchAllRows<Payment>(sb, 'payments'),
      fetchAllRows<Supplier>(sb, 'suppliers'),
      fetchAllRows<SupplierInvoice>(sb, 'supplier_invoices'),
    ]);
    res.json(
      computeRangeReport(
        {
          customers,
          invoices: filterBySeason(rawInvoices, seasonParam),
          payments: filterBySeason(rawPayments, seasonParam),
          suppliers,
          supplierInvoices: filterBySeason(rawSupplierInvoices, seasonParam),
        },
        from,
        to
      )
    );
  } catch (err) {
    handleError(res, err);
  }
});

/* -------- Backup / Restore / Import -------- */
app.get('/api/backup', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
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
    res.json({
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
    });
  } catch (err) {
    handleError(res, err);
  }
});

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
  dropped?: Set<string>,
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

app.post('/api/restore', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const sb = req.sb!;
    const data = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const warnings: string[] = [];
    const restoredCounts: Record<string, number> = {};
    const droppedFields: Record<string, string[]> = {};
    const CHUNK_SIZE = 500;

    for (const { table, columns } of RESTORE_TABLE_COLUMNS) {
      const rawRows = data[table];
      if (!Array.isArray(rawRows) || rawRows.length === 0) continue;

      const allowed = new Set(columns);
      const dropped = new Set<string>();
      const cleanRows = rawRows
        .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && !Array.isArray(r))
        .map((r) => sanitizeRow(r, allowed, dropped));

      if (dropped.size > 0) {
        droppedFields[table] = Array.from(dropped);
      }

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

    if (data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)) {
      const settingsDropped = new Set<string>();
      const cleanSettings = sanitizeRow(
        data.settings as Record<string, unknown>,
        new Set<string>(RESTORE_SETTINGS_COLUMNS),
        settingsDropped,
      );
      if (settingsDropped.size > 0) {
        droppedFields.settings = Array.from(settingsDropped);
      }
      const { error } = await sb
        .from('settings')
        .upsert({ id: 1, ...cleanSettings, updated_at: new Date().toISOString() });
      if (error) {
        warnings.push(`settings: ${error.message}`);
      }
    }

    res.json({ ok: true, warnings, restoredCounts, droppedFields });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/import/customers', requireAuth, async (req: AuthedRequest, res) => {
  const rows = Array.isArray(req.body?.customers) ? req.body.customers : [];
  if (!rows.length) {
    res.status(400).json({ error: 'No customers provided to import' });
    return;
  }
  try {
    const validRows = [];
    for (const r of rows) {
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
    if (!validRows.length) {
      res.status(400).json({ error: 'No valid customer records found in file' });
      return;
    }
    const { data, error } = await req.sb!.from('customers').insert(validRows).select();
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json({ importedCount: (data || []).length });
  } catch (err) {
    handleError(res, err);
  }
});

/* ==================== VITE / STATIC ==================== */

async function start() {
  const isBundledServer = path.basename(__dirname) === 'dist';
  const distCandidates = isBundledServer
    ? [path.resolve(__dirname)]
    : [path.resolve(__dirname, 'dist'), path.resolve(process.cwd(), 'dist')];
  const distDir = distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

  if (isBundledServer || process.env.NODE_ENV === 'production') {
    if (!distDir) {
      throw new Error(
        'Production build not found (missing dist/index.html). Run "npm run build" before starting the server.',
      );
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Krishi Bandhu server running on http://localhost:${PORT}`);
    if (!isSupabaseConfigured()) {
      console.log('Notice: SUPABASE_URL and SUPABASE_ANON_KEY are currently placeholders.');
    }
  });
}

start();
