import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { useListKeyboardNav } from '../lib/useListKeyboardNav.ts';
import { formatRupees, fmtDate } from '../shared/formatters.ts';
import type { SupplierInvoice } from '../shared/types.ts';
import { PurchaseSupplierPickerModal } from '../components/ui/QuickCreateModal.tsx';
import {
  Button,
  Card,
  EmptyState,
  Input,
  KpiCard,
  Label,
  LoadingState,
  LoadMoreBar,
  PageHeader,
  ReportActions,
  Select,
  useViewMode,
  useVisibleCount,
  ViewToggle,
} from '../components/ui/Primitives.tsx';

interface PurchaseRow extends SupplierInvoice {
  supplierName: string;
  balance: number;
}

export function PurchasesPage() {
  const { settings, toast, confirmAction } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const purUrl = `/api/purchases?season=${encodeURIComponent(selectedSeason)}`;
  const cached = api.peek<{
    bills: PurchaseRow[];
    summary: { total: number; paid: number; due: number; count: number };
  }>(purUrl);
  const [bills, setBills] = useState<PurchaseRow[]>(() => cached?.bills || []);
  const [summary, setSummary] = useState(
    () => cached?.summary || { total: 0, paid: 0, due: 0, count: 0 }
  );
  const [loading, setLoading] = useState(() => !cached);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('date-desc');
  const [viewMode, setViewMode] = useViewMode('purchases', 'list');
  const [pickerOpen, setPickerOpen] = useState(false);
  const { visibleCount, loadMore } = useVisibleCount(`${search}|${sortBy}|${selectedSeason}`);

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      setPickerOpen(true);
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, []);

  const load = useCallback(async () => {
    if (!api.peek(purUrl)) setLoading(true);
    try {
      const res = await api.get<{
        bills: PurchaseRow[];
        summary: { total: number; paid: number; due: number; count: number };
      }>(purUrl);
      setBills(res.bills);
      setSummary(res.summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading purchases', 'error');
    } finally {
      setLoading(false);
    }
  }, [purUrl, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const list = bills.filter(
      (b) =>
        !q ||
        b.bill_no.toLowerCase().includes(q) ||
        b.supplierName.toLowerCase().includes(q) ||
        (b.notes || '').toLowerCase().includes(q)
    );
    if (sortBy === 'date-desc') list.sort((a, b) => b.bill_date.localeCompare(a.bill_date));
    else if (sortBy === 'date') list.sort((a, b) => a.bill_date.localeCompare(b.bill_date));
    else if (sortBy === 'total-desc') list.sort((a, b) => Number(b.total) - Number(a.total));
    return list;
  }, [bills, search, sortBy]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const openSupplierBill = useCallback((b: PurchaseRow) => {
    window.location.hash = `#/supplier/${b.supplier_id}`;
  }, []);
  const { rowProps, isRowActive } = useListKeyboardNav({
    items: visibleItems,
    onOpen: openSupplierBill,
    resetKey: `${search}|${sortBy}|${selectedSeason}`,
    disabled: loading,
    rowIdPrefix: 'pur-row',
  });

  async function handleDelete(b: PurchaseRow) {
    const ok = await confirmAction({
      title: 'Delete purchase bill',
      message: `Delete bill "${b.bill_no}" from ${b.supplierName}?`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/purchases/${b.id}`);
      toast('Purchase bill deleted', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const kpis: [string, string | number][] = [
    ['Bills', summary.count],
    ['Total Purchase', formatRupees(summary.total)],
    ['Total Paid', formatRupees(summary.paid)],
    ['Total Due', formatRupees(summary.due)],
  ];
  const tables = [
    {
      head: ['Bill #', 'Date', 'Supplier', 'Total', 'Paid', 'Balance'],
      rows: filtered.map((b) => [
        b.bill_no,
        fmtDate(b.bill_date),
        b.supplierName,
        formatRupees(b.total),
        formatRupees(b.paid),
        formatRupees(b.balance),
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Purchases"
        subtitle={`${filtered.length} of ${bills.length} supplier bills`}
        actions={
          <>
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <ReportActions
              onPrint={() => printReport(settings, 'Purchase Bills Register', kpis, tables)}
              onPdf={() => downloadPdfReport(settings, 'Purchase Bills Register', kpis, tables)}
            />
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard label="Bills" value={summary.count} />
        <KpiCard
          label="Total Purchase"
          value={formatRupees(summary.total)}
          darkValueClass="dark:text-amber-400"
        />
        <KpiCard
          label="Paid (incl. extra)"
          value={formatRupees(summary.paid)}
          darkValueClass="dark:text-emerald-400"
        />
        <KpiCard
          label="Net Due"
          value={formatRupees(summary.due)}
          darkValueClass="dark:text-red-400"
        />
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label>Search</Label>
          <Input
            data-kb-list-search="true"
            placeholder="Bill # or supplier... (press /)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <Label>Sort</Label>
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="date-desc">Newest first</option>
            <option value="date">Oldest first</option>
            <option value="total-desc">Highest amount</option>
          </Select>
        </div>
      </Card>

      {loading ? (
        <Card className="p-0 overflow-hidden">
          <LoadingState label="Loading purchases..." />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No purchase bills yet"
            description="Open any supplier profile to record a new purchase bill."
            action={
              <Button size="sm" onClick={() => (window.location.hash = '#/suppliers')}>
                Go to Suppliers
              </Button>
            }
          />
        </Card>
      ) : viewMode === 'grid' ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {visibleItems.map((b, idx) => (
            <Card
              key={b.id}
              {...rowProps(idx)}
              onClick={() => openSupplierBill(b)}
              className={`flex flex-col justify-between gap-3 cursor-pointer transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/40 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5 ${
                isRowActive(idx) ? 'ring-2 ring-emerald-500/70 border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/40' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {b.bill_no}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">
                      {b.bill_mode === 'itemized'
                        ? `Itemized · ${b.item_count || 0} items`
                        : 'Amount only'}
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {fmtDate(b.bill_date)}
                  </span>
                </div>
                <div className="text-sm font-medium text-emerald-700 dark:text-emerald-400 mt-2 truncate">
                  {b.supplierName}
                </div>
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2.5">
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Total</div>
                    <div className="font-mono tabular-nums font-semibold mt-0.5">
                      {formatRupees(b.total)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Paid</div>
                    <div className="font-mono tabular-nums font-semibold mt-0.5 text-emerald-700 dark:text-emerald-400">
                      {formatRupees(b.paid)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Balance</div>
                    <div
                      className={`font-mono tabular-nums font-bold mt-0.5 ${
                        b.balance > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {formatRupees(b.balance)}
                    </div>
                  </div>
                </div>
                <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 dark:text-red-400"
                    onClick={() => void handleDelete(b)}
                  >
                    Del
                  </Button>
                </div>
              </div>
            </Card>
            ))}
          </div>
          <Card className="p-0 overflow-hidden">
            <LoadMoreBar
              shown={visibleCount}
              total={filtered.length}
              label="purchase bills"
              onLoadMore={loadMore}
            />
          </Card>
        </div>
      ) : (
        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-3 font-medium">Bill #</th>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Supplier</th>
                  <th className="text-right px-4 py-3 font-medium">Total</th>
                  <th className="text-right px-4 py-3 font-medium">Paid</th>
                  <th className="text-right px-4 py-3 font-medium">Balance</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {visibleItems.map((b, idx) => (
                  <tr
                    key={b.id}
                    {...rowProps(idx)}
                    onClick={() => openSupplierBill(b)}
                    className={`transition-colors duration-150 cursor-pointer ${
                      isRowActive(idx)
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/50'
                        : 'hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs sm:text-sm font-medium">{b.bill_no}</div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                        {b.bill_mode === 'itemized'
                          ? `Itemized · ${b.item_count || 0} items`
                          : 'Amount only'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {fmtDate(b.bill_date)}
                    </td>
                    <td className="px-4 py-3">
                      <a href={`#/supplier/${b.supplier_id}`} className="text-emerald-700 dark:text-emerald-400 hover:underline">
                        {b.supplierName}
                      </a>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupees(b.total)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRupees(b.paid)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${b.balance > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
                      {formatRupees(b.balance)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600 dark:text-red-400"
                        onClick={() => void handleDelete(b)}
                      >
                        Del
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMoreBar
            shown={visibleCount}
            total={filtered.length}
            label="purchase bills"
            onLoadMore={loadMore}
          />
        </Card>
      )}
      <PurchaseSupplierPickerModal open={pickerOpen} onClose={() => setPickerOpen(false)} />
    </div>
  );
}
