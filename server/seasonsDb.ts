import type { SupabaseClient } from '@supabase/supabase-js';
import { findSeasonForDate } from '../src/shared/seasons.ts';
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
): Promise<{ hasColumn: boolean; seasonId: string | null }> {
  const { seasons, configured } = await fetchSeasonsSafe(sb);
  if (!configured) return { hasColumn: false, seasonId: null };

  if (requested === null) return { hasColumn: true, seasonId: null };
  if (typeof requested === 'string' && requested.length > 0) {
    return { hasColumn: true, seasonId: requested };
  }

  const matched = findSeasonForDate(seasons, txDate);
  if (matched) return { hasColumn: true, seasonId: matched.id };

  const active = seasons.find((s) => s.status === 'active');
  return { hasColumn: true, seasonId: active?.id ?? null };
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
