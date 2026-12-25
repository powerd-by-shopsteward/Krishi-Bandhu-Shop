import { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  ChevronRight,
  Copy,
  IndianRupee,
  TrendingUp,
  Truck,
  UsersRound,
} from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { CATEGORY_COLORS } from '../shared/constants.ts';
import { fmtDate, formatNum, formatRupees, txDateTime } from '../shared/formatters.ts';
import { SEASON_ALL, computeSeasonSalesBreakdown, filterBySeason } from '../shared/seasons.ts';
import type { DashboardSummary, Invoice } from '../shared/types.ts';
import { SalesTrendCard } from '../components/ui/SalesTrendCard.tsx';
import {
  Button,
  Card,
  DashboardSkeleton,
  EmptyState,
  LoadMoreBar,
  Modal,
  PageHeader,
  ReportActions,
  useVisibleCount,
} from '../components/ui/Primitives.tsx';

type DetailModal = 'today' | 'cust-due' | 'sup-due' | 'all-sales' | null;

export function DashboardPage() {
  const { settings, theme, toast } = useApp();
  const { seasons, seasonsConfigured, selectedSeason, selectedSeasonLabel, setSelectedSeason, seasonVersion } = useSeason();
  const dashPath = `/api/dashboard?season=${encodeURIComponent(selectedSeason)}`;
  const [data, setData] = useState<DashboardSummary | null>(() =>
    api.peek<DashboardSummary>(dashPath)
  );
  const [loading, setLoading] = useState(() => !api.peek<DashboardSummary>(dashPath));
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [fixSql, setFixSql] = useState('');
  const [modal, setModal] = useState<DetailModal>(null);
  const [allTimeInvoices, setAllTimeInvoices] = useState<(Invoice & { customerName: string })[]>(() => {
    const c = api.peek<{ invoices: (Invoice & { customerName: string })[] }>('/api/invoices?season=all');
    return c?.invoices || [];
  });
  const lowStockPager = useVisibleCount('low-stock');
  const modalPager = useVisibleCount(`${modal || 'none'}-${selectedSeason}`);

  const load = useCallback(async (showSkeleton = false) => {
    if (showSkeleton || !api.peek<DashboardSummary>(dashPath)) {
      setLoading(true);
    }
    setError('');
    setErrorCode(undefined);
    try {
      const res = await api.get<DashboardSummary>(dashPath);
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load dashboard';
      const code = err instanceof ApiError ? err.code : undefined;
      if (!api.peek<DashboardSummary>(dashPath)) {
        setError(msg);
        setErrorCode(code);
        if (code === 'SUPABASE_PERMISSION_DENIED' || /permission denied/i.test(msg)) {
          try {
            setFixSql(await api.get<string>('/api/schema/grants'));
          } catch {
            // ignore
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [dashPath]);

  useEffect(() => {
    void load(false);
  }, [load, seasonVersion]);

  async function openSalesModal() {
    setModal('all-sales');
    try {
      const res = await api.get<{ invoices: (Invoice & { customerName: string })[] }>('/api/invoices?season=all');
      setAllTimeInvoices(res.invoices);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load invoices', 'error');
    }
  }

  if (loading && !data) return <DashboardSkeleton />;
  if (error || !data) {
    const isPermError =
      errorCode === 'SUPABASE_PERMISSION_DENIED' || /permission denied/i.test(error);
    return (
      <Card className="flex flex-col gap-3">
        <div>
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
            {isPermError ? 'Supabase table permissions needed' : 'Could not load dashboard'}
          </h2>
          <p className="text-sm text-red-600 dark:text-red-400 mt-1">
            {error || 'Unable to load data'}
          </p>
        </div>
        {isPermError && fixSql && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Run this safe SQL once in your Supabase Dashboard → SQL Editor to grant the signed-in owner role access to all 11 tables (no data is deleted):
            </p>
            <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs overflow-auto max-h-64">
              {fixSql}
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(fixSql);
                    toast('SQL fix copied to clipboard', 'success');
                  } catch {
                    toast('Could not copy SQL', 'error');
                  }
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                Copy SQL Fix
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void load()}>
                Retry
              </Button>
            </div>
          </div>
        )}
        {!(isPermError && fixSql) && (
          <div>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        )}
      </Card>
    );
  }

  const kpis: [string, string | number][] = [
    ['Total Sales', formatRupees(data.totalSales)],
    ["Today's Sales", formatRupees(data.todaySales)],
    ['Customer Due', formatRupees(data.customerDue)],
    ['Supplier Due', formatRupees(data.supplierDue)],
  ];
  const reportTables = [
    {
      title: 'Low Stock Products',
      head: ['Product', 'Stock', 'Low Alert'],
      rows: data.lowStockProducts.map((p) => [
        p.name,
        p.display.stockLabel,
        `${formatNum(p.low_stock_alert)} ${p.dual ? p.base_unit || '' : p.unit || ''}`,
      ]),
    },
  ];

  const cards = [
    {
      label: selectedSeason === SEASON_ALL ? 'Total Sales' : `Sales · ${selectedSeasonLabel}`,
      value: formatRupees(data.totalSales),
      sub: `${data.invoiceCount} invoices · ${selectedSeason === SEASON_ALL ? 'all time' : selectedSeasonLabel}`,
      color: 'text-white dark:text-emerald-400',
      iconBg: 'bg-white/15 text-white dark:bg-emerald-500/15 dark:text-emerald-400',
      icon: IndianRupee,
      onClick: () => void openSalesModal(),
    },
    {
      label: "Today's Sales",
      value: formatRupees(data.todaySales),
      sub: `${data.todayInvoices.length} invoices today`,
      color: 'text-white dark:text-sky-400',
      iconBg: 'bg-white/15 text-white dark:bg-sky-500/15 dark:text-sky-400',
      icon: TrendingUp,
      onClick: () => setModal('today'),
    },
    {
      label: 'Customer Due',
      value: formatRupees(data.customerDue),
      sub: `${data.customersWithDue} customers owe you`,
      color: 'text-white dark:text-rose-400',
      iconBg: 'bg-white/15 text-white dark:bg-rose-500/15 dark:text-rose-400',
      icon: UsersRound,
      onClick: () => setModal('cust-due'),
    },
    {
      label: 'Supplier Due',
      value: formatRupees(data.supplierDue),
      sub: `${data.suppliersWithDue} suppliers to pay`,
      color: 'text-white dark:text-amber-400',
      iconBg: 'bg-white/15 text-white dark:bg-amber-500/15 dark:text-amber-400',
      icon: Truck,
      onClick: () => setModal('sup-due'),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Dashboard"
        subtitle={`Welcome back, ${settings.owner_name}`}
        actions={
          <ReportActions
            onPrint={() => printReport(settings, 'Business Summary', kpis, reportTables, ['dash-chart'])}
            onPdf={() => downloadPdfReport(settings, 'Business Summary', kpis, reportTables, ['dash-chart'])}
          />
        }
      />

      {/* 4 KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              type="button"
              onClick={c.onClick}
              className="group relative overflow-hidden text-left bg-gradient-to-br from-[#043d2e] via-[#085540] to-[#238767] dark:from-[#0f1b15] dark:via-[#101d16] dark:to-[#12261c] border border-emerald-700/35 dark:border-emerald-800/40 hover:border-emerald-500/60 dark:hover:border-emerald-500/45 rounded-2xl p-4 shadow-[0_10px_24px_-14px_rgba(6,78,59,0.55)] hover:shadow-[0_16px_30px_-14px_rgba(6,78,59,0.65)] dark:shadow-none hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-white/10 blur-2xl dark:hidden"
              />
              <div className="relative flex items-start justify-between gap-2">
                <div className="text-xs font-medium text-emerald-100/90 dark:text-neutral-400 leading-snug">
                  {c.label}
                </div>
                <span
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 backdrop-blur-sm transition-transform duration-150 group-hover:scale-110 ${c.iconBg}`}
                >
                  <Icon className="w-4 h-4" strokeWidth={2.2} />
                </span>
              </div>
              <div className={`relative font-mono tabular-nums text-xl sm:text-[22px] font-bold tracking-tight mt-3 ${c.color}`}>
                {c.value}
              </div>
              <div className="relative text-[11px] sm:text-xs text-emerald-100/75 dark:text-neutral-400 mt-1.5 flex items-center justify-between gap-1">
                <span className="truncate">{c.sub}</span>
                <ChevronRight className="w-3.5 h-3.5 opacity-0 -translate-x-1 group-hover:opacity-85 group-hover:translate-x-0 transition-all shrink-0 text-white dark:text-neutral-300" />
              </div>
            </button>
          );
        })}
      </div>

      {/* Trend + Parties */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        <SalesTrendCard data={data} theme={theme} />

        <Card className="flex flex-col gap-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-neutral-100">
            Parties overview
          </h2>
          <div className="flex flex-col gap-2 flex-1 justify-center">
            {[
              {
                href: '#/suppliers',
                label: 'Suppliers',
                sub: `${data.suppliersWithDue} with outstanding due`,
                count: data.supplierCount,
                icon: Truck,
                badge: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
              },
              {
                href: '#/customers',
                label: 'Customers',
                sub: `${data.customersWithDue} with outstanding due`,
                count: data.customerCount,
                icon: UsersRound,
                badge: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
              },
              {
                href: '#/products',
                label: 'Products',
                sub: `${data.lowStockCount} low stock · ${data.outOfStockCount} out of stock`,
                count: data.productCount,
                icon: Boxes,
                badge: 'bg-blue-50 text-blue-700 dark:bg-sky-500/15 dark:text-sky-400',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.href}
                  href={item.href}
                  className="group p-3 rounded-xl border border-transparent hover:border-emerald-900/10 dark:hover:border-neutral-700 hover:bg-[#f4f8f2] dark:hover:bg-neutral-800/70 flex items-center justify-between gap-3 transition-all duration-150"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.badge}`}>
                      <Icon className="w-[18px] h-[18px]" strokeWidth={2.1} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-neutral-100">
                        {item.label}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-neutral-400 truncate mt-0.5">
                        {item.sub}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-neutral-100">
                      {item.count}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-all" />
                  </div>
                </a>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Low Stock Alerts */}
      <Card>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-neutral-100">
            Low stock alerts
          </h2>
          <span className="text-xs text-slate-500 dark:text-neutral-400">
            {data.lowStockProducts.length} items need restocking
          </span>
        </div>
        {data.lowStockProducts.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center text-center gap-2">
            <span className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 flex items-center justify-center">
              <img
                src="./assets/aistudio/check-circle_045d94fd.png"
                alt=""
                draggable={false}
                className="w-7 h-7 object-contain"
              />
            </span>
            <p className="text-sm font-semibold text-slate-800 dark:text-neutral-200">
              All products are well stocked
            </p>
            <p className="text-xs text-slate-500 dark:text-neutral-400">
              No items are below their low-stock alert threshold right now.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left py-2.5 pr-3 font-medium">Product</th>
                  <th className="text-left py-2.5 pr-3 font-medium">Category</th>
                  <th className="text-right py-2.5 pr-3 font-medium">Stock</th>
                  <th className="text-right py-2.5 pr-3 font-medium">Alert at</th>
                  <th className="text-right py-2.5 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.lowStockProducts.slice(0, lowStockPager.visibleCount).map((p) => {
                  const unit = p.dual ? p.base_unit || '' : p.unit || '';
                  const cat = p.category || 'Other';
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                        {p.name}
                      </td>
                      <td className={`py-2.5 pr-3 text-xs ${CATEGORY_COLORS[cat] || CATEGORY_COLORS.Other}`}>
                        {cat}
                      </td>
                      <td
                        className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${
                          p.status === 'OUT'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {p.display.stockLabel}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {formatNum(p.low_stock_alert)} {unit}
                      </td>
                      <td className="py-2.5 text-right">
                        <a href={`#/products?search=${encodeURIComponent(p.name)}`}>
                          <Button size="sm" variant="ghost">
                            View
                          </Button>
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="-mx-4 sm:-mx-5 mt-1">
              <LoadMoreBar
                shown={lowStockPager.visibleCount}
                total={data.lowStockProducts.length}
                label="items"
                onLoadMore={lowStockPager.loadMore}
              />
            </div>
          </div>
        )}
      </Card>

      {/* Modals */}
      <Modal
        open={modal === 'all-sales' || modal === 'today'}
        title={
          modal === 'today'
            ? "Today's Sales"
            : selectedSeason === SEASON_ALL
              ? 'Total Sales — All Time & Season Breakdown'
              : `Total Sales — ${selectedSeasonLabel}`
        }
        onClose={() => setModal(null)}
        maxWidth="max-w-3xl"
      >
        {(() => {
          const isAllSales = modal === 'all-sales';
          const list = isAllSales
            ? filterBySeason(allTimeInvoices, selectedSeason)
            : data.todayInvoices;
          const breakdown = isAllSales && seasonsConfigured
            ? computeSeasonSalesBreakdown(allTimeInvoices, seasons)
            : [];

          return (
            <div className="space-y-4">
              {isAllSales && (
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Current view: <strong className="text-slate-800 dark:text-slate-100">{selectedSeasonLabel}</strong>
                  </div>
                  <div className="font-mono tabular-nums text-base font-bold text-emerald-700 dark:text-emerald-400">
                    {formatRupees(data.totalSales)} ({data.invoiceCount} invoices)
                  </div>
                </div>
              )}

              {breakdown.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                    <span>Season-wise Sales Breakdown</span>
                    <button
                      type="button"
                      onClick={() => setSelectedSeason(SEASON_ALL)}
                      className={`text-[11px] font-medium cursor-pointer hover:underline ${
                        selectedSeason === SEASON_ALL
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-slate-500'
                      }`}
                    >
                      Show All Time
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
                          <th className="text-left px-3 py-2 font-medium">Season</th>
                          <th className="text-left px-3 py-2 font-medium">Dates</th>
                          <th className="text-right px-3 py-2 font-medium">Invoices</th>
                          <th className="text-right px-3 py-2 font-medium">Sales</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {breakdown.map((row) => {
                          const rowKey = row.seasonId ?? '__UNTAGGED__';
                          const isActive =
                            selectedSeason === (row.seasonId ?? 'untagged');
                          return (
                            <tr
                              key={rowKey}
                              onClick={() => setSelectedSeason(row.seasonId ?? 'untagged')}
                              className={`cursor-pointer transition-colors ${
                                isActive
                                  ? 'bg-emerald-50/80 dark:bg-emerald-950/40'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    row.status === 'active'
                                      ? 'bg-emerald-500'
                                      : row.status === 'untagged'
                                        ? 'bg-amber-500'
                                        : 'bg-slate-300 dark:bg-slate-600'
                                  }`}
                                />
                                <span>{row.name}</span>
                              </td>
                              <td className="px-3 py-2 text-slate-500 tabular-nums">
                                {row.started_at
                                  ? `${fmtDate(row.started_at)} → ${row.ended_at ? fmtDate(row.ended_at) : 'Present'}`
                                  : '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {row.invoiceCount}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                {formatRupees(row.totalSales)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {!list.length ? (
                <EmptyState title="No invoices found for this view" />
              ) : (
                <div className="overflow-x-auto max-h-[50vh]">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                        <th className="text-left py-2 pr-3 font-medium">Invoice</th>
                        <th className="text-left py-2 pr-3 font-medium">Date</th>
                        <th className="text-right py-2 pr-3 font-medium">Total</th>
                        <th className="text-right py-2 pr-3 font-medium">Paid</th>
                        <th className="text-right py-2 font-medium">Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {list.slice(0, modalPager.visibleCount).map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-2 pr-3">
                            <a
                              href={`#/invoice/${inv.id}`}
                              onClick={() => setModal(null)}
                              className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              {inv.invoice_no}
                            </a>
                          </td>
                          <td className="py-2 pr-3 text-xs text-slate-500 tabular-nums">
                            {txDateTime(inv as unknown as Record<string, unknown>, 'invoice_date')}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums">
                            {formatRupees(inv.total)}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatRupees(inv.paid)}
                          </td>
                          <td className="py-2 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                            {formatRupees(inv.due)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <LoadMoreBar
                    shown={modalPager.visibleCount}
                    total={list.length}
                    label="invoices"
                    onLoadMore={modalPager.loadMore}
                  />
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={modal === 'cust-due'}
        title="Customer Dues"
        onClose={() => setModal(null)}
        maxWidth="max-w-3xl"
      >
        <div className="mb-3 flex items-center justify-between text-sm">
          <span className="text-slate-500">Total outstanding</span>
          <span className="font-mono tabular-nums font-bold text-red-600 dark:text-red-400">
            {formatRupees(data.customerDue)}
          </span>
        </div>
        {data.customersDueList.length === 0 ? (
          <EmptyState title="No pending customer dues" />
        ) : (
          <div className="overflow-x-auto max-h-[60vh]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="text-left py-2 pr-3 font-medium">Customer</th>
                  <th className="text-left py-2 pr-3 font-medium">Phone</th>
                  <th className="text-right py-2 pr-3 font-medium">Rating</th>
                  <th className="text-right py-2 font-medium">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.customersDueList.slice(0, modalPager.visibleCount).map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-3">
                      <a
                        href={`#/customer/${c.id}`}
                        onClick={() => setModal(null)}
                        className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        {c.name}
                      </a>
                    </td>
                    <td className="py-2 pr-3 text-xs text-slate-500">{c.phone || '-'}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      {c.rating}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums font-semibold text-red-600 dark:text-red-400">
                      {formatRupees(c.due)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMoreBar
              shown={modalPager.visibleCount}
              total={data.customersDueList.length}
              label="customers"
              onLoadMore={modalPager.loadMore}
            />
          </div>
        )}
      </Modal>

      <Modal
        open={modal === 'sup-due'}
        title="Supplier Dues"
        onClose={() => setModal(null)}
        maxWidth="max-w-3xl"
      >
        <div className="mb-3 flex items-center justify-between text-sm">
          <span className="text-slate-500">Total payable</span>
          <span className="font-mono tabular-nums font-bold text-red-600 dark:text-red-400">
            {formatRupees(data.supplierDue)}
          </span>
        </div>
        {data.suppliersDueList.length === 0 ? (
          <EmptyState title="No pending supplier dues" />
        ) : (
          <div className="overflow-x-auto max-h-[60vh]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="text-left py-2 pr-3 font-medium">Supplier</th>
                  <th className="text-right py-2 pr-3 font-medium">Purchase</th>
                  <th className="text-right py-2 pr-3 font-medium">Paid</th>
                  <th className="text-right py-2 font-medium">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.suppliersDueList.slice(0, modalPager.visibleCount).map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-3">
                      <a
                        href={`#/supplier/${s.id}`}
                        onClick={() => setModal(null)}
                        className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        {s.name}
                      </a>
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums">
                      {formatRupees(s.totals.total_purchase)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRupees(s.totals.total_paid)}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums font-semibold text-red-600 dark:text-red-400">
                      {formatRupees(s.totals.total_due)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMoreBar
              shown={modalPager.visibleCount}
              total={data.suppliersDueList.length}
              label="suppliers"
              onLoadMore={modalPager.loadMore}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
