import type {
  Invoice,
  Payment,
  Season,
  SeasonSalesBreakdownRow,
  SupplierInvoice,
  SupplierPayment,
} from './types.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export const SEASON_ALL = 'all';
export const SEASON_UNTAGGED = 'untagged';

/**
 * Finds the best matching season for a transaction date based on [started_at, ended_at].
 * Prefers ended/bounded seasons that exactly contain the date, then open-ended active seasons.
 */
export function findSeasonForDate(seasons: Season[], dateStr: string): Season | null {
  const clean = String(dateStr || '').slice(0, 10);
  if (!clean || !seasons.length) return null;

  const sorted = [...seasons].sort((a, b) =>
    (b.started_at || '').localeCompare(a.started_at || '')
  );

  // First prefer exact bounded ranges (so historical edits snap accurately to their season)
  for (const s of sorted) {
    if (s.started_at && s.ended_at && clean >= s.started_at && clean <= s.ended_at) {
      return s;
    }
  }
  // Then open-ended seasons covering >= started_at
  for (const s of sorted) {
    if (s.started_at && !s.ended_at && clean >= s.started_at) {
      return s;
    }
  }
  return null;
}

/**
 * Checks whether a record belongs to the selected universal season filter.
 * - 'all'      -> everything
 * - 'untagged' -> only records with no season_id
 * - <uuid>     -> records tagged with that season_id
 */
export function matchesSeason(
  recordSeasonId: string | null | undefined,
  selectedSeason: string
): boolean {
  if (!selectedSeason || selectedSeason === SEASON_ALL) return true;
  if (selectedSeason === SEASON_UNTAGGED) return !recordSeasonId;
  return recordSeasonId === selectedSeason;
}

export function filterBySeason<T extends { season_id?: string | null }>(
  rows: T[],
  selectedSeason: string
): T[] {
  if (!selectedSeason || selectedSeason === SEASON_ALL) return rows;
  return rows.filter((r) => matchesSeason(r.season_id, selectedSeason));
}

export function computeNextSeasonName(seasons: Season[]): string {
  const nums = seasons
    .map((s) => {
      const m = /^season\s+(\d+)$/i.exec(s.name.trim());
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => n > 0);
  const next = nums.length ? Math.max(...nums) + 1 : seasons.length + 1;
  return `Season ${next}`;
}

export function computeSeasonSalesBreakdown(
  invoices: Invoice[],
  seasons: Season[]
): SeasonSalesBreakdownRow[] {
  const ordered = [...seasons].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return (b.started_at || '').localeCompare(a.started_at || '');
  });

  const rows: SeasonSalesBreakdownRow[] = ordered.map((s) => {
    const invs = invoices.filter((i) => i.season_id === s.id);
    return {
      seasonId: s.id,
      name: s.name,
      status: s.status,
      started_at: s.started_at,
      ended_at: s.ended_at,
      invoiceCount: invs.length,
      totalSales: round2(invs.reduce((acc, i) => acc + Number(i.total || 0), 0)),
      totalPaid: round2(invs.reduce((acc, i) => acc + Number(i.paid || 0), 0)),
      totalDue: round2(invs.reduce((acc, i) => acc + Number(i.due || 0), 0)),
    };
  });

  const untagged = invoices.filter((i) => !i.season_id);
  if (untagged.length > 0) {
    rows.push({
      seasonId: SEASON_UNTAGGED,
      name: 'Untagged / Off-Season',
      status: 'untagged',
      invoiceCount: untagged.length,
      totalSales: round2(untagged.reduce((acc, i) => acc + Number(i.total || 0), 0)),
      totalPaid: round2(untagged.reduce((acc, i) => acc + Number(i.paid || 0), 0)),
      totalDue: round2(untagged.reduce((acc, i) => acc + Number(i.due || 0), 0)),
    });
  }

  return rows;
}

export function computeCustomerSeasonTotals(
  invoices: Invoice[],
  payments: Payment[],
  selectedSeason: string
): { bought: number; paid: number; due: number; invoiceCount: number; paymentCount: number } {
  const sInv = filterBySeason(invoices, selectedSeason);
  const sPay = filterBySeason(payments, selectedSeason);
  const bought = round2(sInv.reduce((s, i) => s + Number(i.total || 0), 0));
  const invPaid = round2(sInv.reduce((s, i) => s + Number(i.paid || 0), 0));
  const extraPaid = round2(sPay.reduce((s, p) => s + Number(p.amount || 0), 0));
  const paid = round2(invPaid + extraPaid);
  return {
    bought,
    paid,
    due: Math.max(0, round2(bought - paid)),
    invoiceCount: sInv.length,
    paymentCount: sPay.length,
  };
}

export function computeSupplierSeasonTotals(
  bills: SupplierInvoice[],
  payments: SupplierPayment[],
  selectedSeason: string
): { purchased: number; paid: number; due: number; billCount: number } {
  const sBills = filterBySeason(bills, selectedSeason);
  const sPay = filterBySeason(payments, selectedSeason);
  const purchased = round2(sBills.reduce((s, b) => s + Number(b.total || 0), 0));
  const billPaid = round2(sBills.reduce((s, b) => s + Number(b.paid || 0), 0));
  const extraPaid = round2(sPay.reduce((s, p) => s + Number(p.amount || 0), 0));
  const paid = round2(billPaid + extraPaid);
  return {
    purchased,
    paid,
    due: Math.max(0, round2(purchased - paid)),
    billCount: sBills.length,
  };
}

export function seasonLabelForId(selectedSeason: string, seasons: Season[]): string {
  if (!selectedSeason || selectedSeason === SEASON_ALL) return 'All Time';
  if (selectedSeason === SEASON_UNTAGGED) return 'Untagged';
  return seasons.find((s) => s.id === selectedSeason)?.name || 'Season';
}
