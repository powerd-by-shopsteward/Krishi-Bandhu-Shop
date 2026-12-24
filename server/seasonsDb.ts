import type { SupabaseClient } from '@supabase/supabase-js';
import { findSeasonForDate } from '../src/shared/seasons.ts';
import { getSeasonInvoicePrefix } from './calculations.ts';
import type { Season } from '../src/shared/types.ts';

export const SEASON_TX_TABLES = [
  { table: 'invoices', dateCol: 'invoice_date' },
  { table: 'payments', dateCol: 'payment_date' },
  { table: 'supplier_invoices', dateCol: 'bill_date' },
  { table: 'supplier_payments', dateCol: 'payment_date' },
  { table: 'returns', dateCol: 'return_date' },
  { table: 'expenses', dateCol: 'expense_date' },
] as const;

export type SeasonTxTable = (typeof SEASON_TX_TABLES)[number]['table'];

export function isMissingSeasonSchema(err: { message?: string } | null | undefined): boolean {
  const msg = String(err?.message || '');
  return (
    /(relation|table).*seasons.*(does not exist|not found)/i.test(msg) ||
    /column.*season_id.*does not exist/i.test(msg) ||
    /schema cache/i.test(msg) && /(seasons|season_id)/i.test(msg)
  );
}

export async function fetchSeasonsSafe(
  sb: SupabaseClient
): Promise<{ seasons: Season[]; configured: boolean }> {
  const { data, error } = await sb
    .from('seasons')
    .select('*')
    .order('started_at', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingSeasonSchema(error)) {
      return { seasons: [], configured: false };
    }
    throw new Error(error.message);
  }
  return { seasons: (data || []) as Season[], configured: true };
}

/**
 * Resolves season_id for a newly created or edited transaction:
 * - explicit UUID string -> keep as override
 * - explicit null        -> save untagged override
 * - undefined            -> auto-match by transaction date range, falling back to active season
 */
export async function resolveSeasonIdForTx(
  sb: SupabaseClient,
  requested: string | null | undefined,
  txDate: string
): Promise<{ hasColumn: boolean; seasonId: string | null; season: Season | null }> {
  const { seasons, configured } = await fetchSeasonsSafe(sb);
  if (!configured) return { hasColumn: false, seasonId: null, season: null };

  if (requested === null) return { hasColumn: true, seasonId: null, season: null };
  if (typeof requested === 'string' && requested.length > 0) {
    const found = seasons.find((s) => s.id === requested) || null;
    return { hasColumn: true, seasonId: requested, season: found };
  }

  const matched = findSeasonForDate(seasons, txDate);
  if (matched) return { hasColumn: true, seasonId: matched.id, season: matched };

  const active = seasons.find((s) => s.status === 'active') || null;
  return { hasColumn: true, seasonId: active?.id ?? null, season: active };
}

/**
 * Re-assigns transactions across all 6 tables whose dates fall into a different season range.
 * Groups row IDs by target season_id and updates in safe batches.
 */
export async function recalcSeasonsByDateRange(
  sb: SupabaseClient
): Promise<{ updated: number; seasonsCount: number }> {
  const { seasons, configured } = await fetchSeasonsSafe(sb);
  if (!configured || seasons.length === 0) {
    return { updated: 0, seasonsCount: seasons.length };
  }

  let updated = 0;

  for (const { table, dateCol } of SEASON_TX_TABLES) {
    const PAGE = 1000;
    let from = 0;
    const changesBySeason = new Map<string, string[]>();

    while (true) {
      const { data, error } = await sb
        .from(table)
        .select(`id, season_id, ${dateCol}`)
        .range(from, from + PAGE - 1);
      if (error) {
        if (isMissingSeasonSchema(error)) return { updated, seasonsCount: seasons.length };
        break;
      }
      const rows = (data || []) as unknown as Record<string, string | null>[];
      for (const row of rows) {
        const dt = String(row[dateCol] || '').slice(0, 10);
        if (!dt) continue;
        const matched = findSeasonForDate(seasons, dt);
        const nextSeasonId = matched ? matched.id : null;
        const currentSeasonId = row.season_id || null;
        if (nextSeasonId !== currentSeasonId) {
          const key = nextSeasonId ?? '__NULL__';
          const list = changesBySeason.get(key) || [];
          list.push(String(row.id));
          changesBySeason.set(key, list);
        }
      }
      if (rows.length < PAGE) break;
      from += PAGE;
    }

    for (const [key, ids] of changesBySeason.entries()) {
      const targetVal = key === '__NULL__' ? null : key;
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const { error } = await sb.from(table).update({ season_id: targetVal }).in('id', chunk);
        if (!error) updated += chunk.length;
      }
    }
  }

  return { updated, seasonsCount: seasons.length };
}

export async function countSeasonRecords(
  sb: SupabaseClient,
  seasonId: string
): Promise<number> {
  let total = 0;
  for (const { table } of SEASON_TX_TABLES) {
    const { count, error } = await sb
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('season_id', seasonId);
    if (!error && typeof count === 'number') total += count;
  }
  return total;
}

export async function reassignSingleRecordSeason(
  sb: SupabaseClient,
  table: SeasonTxTable,
  recordId: string,
  seasonId: string | null
): Promise<void> {
  const { error } = await sb.from(table).update({ season_id: seasonId }).eq('id', recordId);
  if (error) throw new Error(error.message);
}

/**
 * Safely renumbers all regular invoices (excluding OLD- and RET-) inside a season
 * chronologically into KB-<YY>-<A|B|initial>-0001, 0002, ...
 * Uses a two-phase temporary rename so UNIQUE(invoice_no) never collides.
 */
export async function renumberSeasonInvoices(
  sb: SupabaseClient,
  seasonId: string
): Promise<{ updated: number; prefix: string; count: number }> {
  const { seasons, configured } = await fetchSeasonsSafe(sb);
  if (!configured) throw new Error('Seasons table is not set up yet.');
  const season = seasons.find((s) => s.id === seasonId);
  if (!season) throw new Error('Season not found');

  const prefix = getSeasonInvoicePrefix(season, season.started_at);

  // Fetch all invoices (paginated) so we avoid collisions with any other season
  const PAGE = 1000;
  let from = 0;
  const allInvoices: {
    id: string;
    invoice_no: string;
    season_id: string | null;
    invoice_date: string;
    tx_time: string | null;
    created_at: string;
  }[] = [];
  while (true) {
    const { data, error } = await sb
      .from('invoices')
      .select('id, invoice_no, season_id, invoice_date, tx_time, created_at')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const chunk = (data || []) as typeof allInvoices;
    allInvoices.push(...chunk);
    if (chunk.length < PAGE) break;
    from += PAGE;
  }

  const seasonInvoices = allInvoices
    .filter((inv) => {
      if (inv.season_id !== seasonId) return false;
      const no = String(inv.invoice_no || '').trim().toUpperCase();
      return !no.startsWith('OLD-') && !no.startsWith('RET-');
    })
    .sort((a, b) => {
      const da = `${a.invoice_date || ''} ${a.tx_time || ''} ${a.created_at || ''} ${a.id}`;
      const db = `${b.invoice_date || ''} ${b.tx_time || ''} ${b.created_at || ''} ${b.id}`;
      return da.localeCompare(db);
    });

  if (seasonInvoices.length === 0) {
    return { updated: 0, prefix, count: 0 };
  }

  const takenByOthers = new Set(
    allInvoices
      .filter((inv) => inv.season_id !== seasonId)
      .map((inv) => String(inv.invoice_no || '').trim().toUpperCase())
  );

  const plan: { id: string; oldNo: string; newNo: string }[] = [];
  let seq = 1;
  for (const inv of seasonInvoices) {
    let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    while (takenByOthers.has(candidate.toUpperCase())) {
      seq += 1;
      candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    }
    seq += 1;
    if (inv.invoice_no !== candidate) {
      plan.push({ id: inv.id, oldNo: inv.invoice_no, newNo: candidate });
    }
  }

  if (plan.length === 0) {
    return { updated: 0, prefix, count: seasonInvoices.length };
  }

  // Phase 1: assign unique temporary numbers
  const stamp = Date.now().toString(36);
  for (let i = 0; i < plan.length; i++) {
    const tmp = `__TMP_${stamp}_${i + 1}`;
    const { error } = await sb.from('invoices').update({ invoice_no: tmp }).eq('id', plan[i].id);
    if (error) throw new Error(error.message);
  }

  // Phase 2: assign final sequential numbers
  for (const item of plan) {
    const { error } = await sb
      .from('invoices')
      .update({ invoice_no: item.newNo })
      .eq('id', item.id);
    if (error) throw new Error(error.message);
  }

  return { updated: plan.length, prefix, count: seasonInvoices.length };
}

/** Manually renames a single invoice's number with uniqueness verification. */
export async function updateInvoiceNumber(
  sb: SupabaseClient,
  invoiceId: string,
  rawInvoiceNo: string
): Promise<{ invoice: Record<string, unknown>; previousNo: string }> {
  const nextNo = String(rawInvoiceNo || '').trim();
  if (!nextNo) throw new Error('Invoice number cannot be empty');
  if (nextNo.length > 40) throw new Error('Invoice number is too long (max 40 characters)');

  const { data: current, error: curErr } = await sb
    .from('invoices')
    .select('id, invoice_no')
    .eq('id', invoiceId)
    .maybeSingle();
  if (curErr || !current) throw new Error('Invoice not found');

  const previousNo = String(current.invoice_no || '');
  if (previousNo === nextNo) {
    const { data: full } = await sb.from('invoices').select('*').eq('id', invoiceId).single();
    return { invoice: (full || current) as Record<string, unknown>, previousNo };
  }

  const { data: clash } = await sb
    .from('invoices')
    .select('id')
    .eq('invoice_no', nextNo)
    .neq('id', invoiceId)
    .maybeSingle();
  if (clash) throw new Error(`Invoice number "${nextNo}" is already used by another invoice`);

  const { data: updated, error } = await sb
    .from('invoices')
    .update({ invoice_no: nextNo })
    .eq('id', invoiceId)
    .select()
    .single();
  if (error || !updated) throw new Error(error?.message || 'Could not update invoice number');

  return { invoice: updated as Record<string, unknown>, previousNo };
}
