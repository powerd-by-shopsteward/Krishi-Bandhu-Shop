import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { useListKeyboardNav } from '../lib/useListKeyboardNav.ts';
import { fmtDate, formatRupees, txDate } from '../shared/formatters.ts';
import type { Invoice } from '../shared/types.ts';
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

interface InvoiceRow extends Invoice {
  customerName: string;
  customerPhone: string;
}

export function InvoicesPage() {
  const { settings, toast, confirmAction } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const invUrl = `/api/invoices?season=${encodeURIComponent(selectedSeason)}`;
  const cached = api.peek<{
    invoices: InvoiceRow[];
    summary: { count: number; totalSales: number; totalPaid: number; totalDue: number };
  }>(invUrl);
  const [invoices, setInvoices] = useState<InvoiceRow[]>(() => cached?.invoices || []);
  const [summary, setSummary] = useState(
    () => cached?.summary || { count: 0, totalSales: 0, totalPaid: 0, totalDue: 0 }
  );
  const [loading, setLoading] = useState(() => !cached);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState('date-desc');
  const [viewMode, setViewMode] = useViewMode('invoices', 'list');
  const { visibleCount, loadMore } = useVisibleCount(`${search}|${statusFilter}|${sortBy}|${selectedSeason}`);

  const load = useCallback(async () => {
    if (!api.peek(invUrl)) setLoading(true);
    try {
      const res = await api.get<{
        invoices: InvoiceRow[];
        summary: { count: number; totalSales: number; totalPaid: number; totalDue: number };
      }>(invUrl);
      setInvoices(res.invoices);
      setSummary(res.summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading invoices', 'error');
    } finally {
      setLoading(false);
    }
  }, [invUrl, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      window.location.hash = '#/invoice/new';
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, []);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const list = invoices.filter((inv) => {
      if (
        q &&
        !inv.invoice_no.toLowerCase().includes(q) &&
        !inv.customerName.toLowerCase().includes(q) &&
        !(inv.customerPhone || '').includes(q)
      ) {
        return false;
      }
      if (statusFilter === 'due' && !(Number(inv.due) > 0)) return false;
      if (statusFilter === 'paid' && Number(inv.due) > 0) return false;
      if (statusFilter === 'regular' && (inv.invoice_no.startsWith('OLD-') || inv.invoice_no.startsWith('RET-'))) {
        return false;
      }
      if (statusFilter === 'returns' && !inv.invoice_no.startsWith('RET-')) return false;
      return true;
    });

    if (sortBy === 'date-desc') {
      list.sort((a, b) => txDate(b as unknown as Record<string, unknown>, 'invoice_date').localeCompare(txDate(a as unknown as Record<string, unknown>, 'invoice_date')));
    } else if (sortBy === 'date') {
      list.sort((a, b) => txDate(a as unknown as Record<string, unknown>, 'invoice_date').localeCompare(txDate(b as unknown as Record<string, unknown>, 'invoice_date')));
    } else if (sortBy === 'total-desc') {
      list.sort((a, b) => Number(b.total) - Number(a.total));
    } else if (sortBy === 'due-desc') {
      list.sort((a, b) => Number(b.due) - Number(a.due));
    }
    return list;
  }, [invoices, search, statusFilter, sortBy]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const openInvoice = useCallback((inv: InvoiceRow) => {
    window.location.hash = `#/invoice/${inv.id}`;
  }, []);
  const { rowProps, isRowActive } = useListKeyboardNav({
    items: visibleItems,
    onOpen: openInvoice,
    resetKey: `${search}|${statusFilter}|${sortBy}|${selectedSeason}`,
    disabled: loading,
    rowIdPrefix: 'inv-row',
  });

  async function handleDelete(inv: InvoiceRow) {
    const isSpecial = inv.invoice_no.startsWith('OLD-') || inv.invoice_no.startsWith('RET-');
    const ok = await confirmAction({
      title: 'Delete invoice',
      message: isSpecial
        ? `Delete ${inv.invoice_no}? Customer balance will update automatically.`
        : `Delete ${inv.invoice_no}? Product stock will be restored automatically.`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/invoices/${inv.id}`);
      toast('Invoice deleted and stock restored', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const kpis: [string, string | number][] = [
    ['Invoices', summary.count],
    ['Total Sales', formatRupees(summary.totalSales)],
    ['Collected', formatRupees(summary.totalPaid)],
    ['Total Due', formatRupees(summary.totalDue)],
  ];
  const tables = [
    {
      head: ['Invoice', 'Date', 'Customer', 'Total', 'Paid', 'Due'],
      rows: filtered.map((i) => [
        i.invoice_no,
        fmtDate(txDate(i as unknown as Record<string, unknown>, 'invoice_date')),
        i.customerName,
        formatRupees(i.total),
        formatRupees(i.paid),
        formatRupees(i.due),
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Invoices"
        subtitle={`${filtered.length} of ${invoices.length} invoices`}
        actions={
          <>
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <ReportActions
              onPrint={() => printReport(settings, 'Invoices Register', kpis, tables)}
              onPdf={() => downloadPdfReport(settings, 'Invoices Register', kpis, tables)}
            />
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard label="Invoices" value={summary.count} />
        <KpiCard
          label="Total Sales"
          value={formatRupees(summary.totalSales)}
          darkValueClass="dark:text-emerald-400"
        />
        <KpiCard
          label="Paid"
          value={formatRupees(summary.totalPaid)}
          darkValueClass="dark:text-sky-400"
        />
        <KpiCard
          label="Total Due"
          value={formatRupees(summary.totalDue)}
          darkValueClass="dark:text-red-400"
        />
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <Label>Search</Label>
          <Input
            data-kb-list-search="true"
            placeholder="Invoice #, customer, or phone... (press /)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <Label>Filter</Label>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All entries</option>
            <option value="regular">Regular invoices</option>
            <option value="due">With due</option>
            <option value="paid">Paid / Cleared</option>
            <option value="returns">Return credit notes</option>
          </Select>
        </div>
        <div>
          <Label>Sort</Label>
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="date-desc">Newest first</option>
            <option value="date">Oldest first</option>
            <option value="total-desc">Highest amount</option>
            <option value="due-desc">Highest due</option>
          </Select>
        </div>
      </Card>

      {loading ? (
        <Card className="p-0 overflow-hidden">
          <LoadingState label="Loading invoices..." />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No invoices found"
            description="Create a new invoice or adjust your filters."
            action={
              <Button
                size="sm"
                onClick={() => {
                  window.location.hash = '#/invoice/new';
                }}
              >
                + New Invoice
              </Button>
            }
          />
        </Card>
      ) : viewMode === 'grid' ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {visibleItems.map((inv, idx) => {
            const isReturn = inv.invoice_no.startsWith('RET-');
            const isOld = inv.invoice_no.startsWith('OLD-');
            return (
              <Card
                key={inv.id}
                {...rowProps(idx)}
                onClick={() => openInvoice(inv)}
                className={`flex flex-col justify-between gap-3 cursor-pointer transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/40 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5 ${
                  isRowActive(idx) ? 'ring-2 ring-emerald-500/70 border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/40' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                        {inv.invoice_no}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {fmtDate(txDate(inv as unknown as Record<string, unknown>, 'invoice_date'))}
                        {isReturn ? ' · Refund' : isOld ? ' · Old Due' : ''}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        Number(inv.due) > 0
                          ? 'text-red-600 dark:text-red-400'
                          : Number(inv.due) < 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {Number(inv.due) > 0 ? 'DUE' : Number(inv.due) < 0 ? 'CREDIT' : 'PAID'}
                    </span>
                  </div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate mt-2.5">
                    {inv.customerName}
                  </div>
                  {inv.customerPhone && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {inv.customerPhone}
                    </div>
                  )}
                </div>

                <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2.5">
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Total</div>
                      <div className="font-mono tabular-nums font-semibold mt-0.5 text-slate-900 dark:text-slate-100">
                        {formatRupees(inv.total)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Paid</div>
                      <div className="font-mono tabular-nums font-semibold mt-0.5 text-emerald-700 dark:text-emerald-400">
                        {formatRupees(inv.paid)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Due</div>
                      <div
                        className={`font-mono tabular-nums font-bold mt-0.5 ${
                          Number(inv.due) > 0
                            ? 'text-red-600 dark:text-red-400'
                            : Number(inv.due) < 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatRupees(inv.due)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="flex-1"
                      onClick={() => {
                        window.location.hash = `#/invoice/${inv.id}`;
                      }}
                    >
                      View
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 dark:text-red-400"
                      onClick={() => void handleDelete(inv)}
                    >
                      Del
                    </Button>
                  </div>
                </div>
              </Card>
            );
            })}
          </div>
          <Card className="p-0 overflow-hidden">
            <LoadMoreBar
              shown={visibleCount}
              total={filtered.length}
              label="invoices"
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
                  <th className="text-left px-4 py-3 font-medium">Invoice #</th>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-right px-4 py-3 font-medium">Total</th>
                  <th className="text-right px-4 py-3 font-medium">Paid</th>
                  <th className="text-right px-4 py-3 font-medium">Due</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {visibleItems.map((inv, idx) => {
                  const isReturn = inv.invoice_no.startsWith('RET-');
                  const isOld = inv.invoice_no.startsWith('OLD-');
                  return (
                    <tr
                      key={inv.id}
                      {...rowProps(idx)}
                      onClick={() => openInvoice(inv)}
                      className={`transition-colors duration-150 cursor-pointer ${
                        isRowActive(idx)
                          ? 'bg-emerald-50/90 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/50'
                          : 'hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60'
                      }`}
                    >
                      <td className="px-4 py-3 font-mono text-xs sm:text-sm font-medium whitespace-nowrap">
                        <a
                          href={`#/invoice/${inv.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          {inv.invoice_no}
                        </a>
                        {isReturn && (
                          <span className="ml-1.5 text-[11px] font-sans text-amber-600 dark:text-amber-400">
                            · Refund
                          </span>
                        )}
                        {isOld && (
                          <span className="ml-1.5 text-[11px] font-sans text-slate-500 dark:text-slate-400">
                            · Old Due
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {fmtDate(txDate(inv as unknown as Record<string, unknown>, 'invoice_date'))}
                      </td>
                      <td className="px-4 py-3 text-slate-800 dark:text-slate-200 max-w-[180px] truncate">
                        {inv.customer_id ? (
                          <a
                            href={`#/customer/${inv.customer_id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="hover:underline"
                          >
                            {inv.customerName}
                          </a>
                        ) : (
                          inv.customerName
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatRupees(inv.total)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatRupees(inv.paid)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          Number(inv.due) > 0
                            ? 'text-red-600 dark:text-red-400'
                            : Number(inv.due) < 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatRupees(inv.due)}
                      </td>
                      <td
                        className="px-4 py-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              window.location.hash = `#/invoice/${inv.id}`;
                            }}
                          >
                            View
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-600 dark:text-red-400"
                            onClick={() => void handleDelete(inv)}
                          >
                            Del
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <LoadMoreBar
            shown={visibleCount}
            total={filtered.length}
            label="invoices"
            onLoadMore={loadMore}
          />
        </Card>
      )}
    </div>
  );
}
