import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, productLineLabel, todayStr } from '../shared/formatters.ts';
import type { InvoiceMarginRow, MarginSummary } from '../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  Input,
  KpiCard,
  Label,
  LoadingState,
  LoadMoreBar,
  Modal,
  PageHeader,
  ReportActions,
  Select,
  useVisibleCount,
} from '../components/ui/Primitives.tsx';

export function MarginPage() {
  const { settings, toast } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const [preset, setPreset] = useState<'all' | 'today' | 'week' | 'month' | 'year' | 'custom'>('all');
  const [from, setFrom] = useState('2020-01-01');
  const [to, setTo] = useState(todayStr());
  const [sortBy, setSortBy] = useState('date-desc');
  const queryUrl = `/api/margin?from=${encodeURIComponent(preset === 'all' ? '0000-01-01' : from)}&to=${encodeURIComponent(preset === 'all' ? '9999-12-31' : to)}&sortBy=${encodeURIComponent(sortBy)}&season=${encodeURIComponent(selectedSeason)}`;
  const cached = api.peek<MarginSummary>(queryUrl);
  const [data, setData] = useState<MarginSummary | null>(() => cached || null);
  const [loading, setLoading] = useState(() => !cached);
  const [selected, setSelected] = useState<InvoiceMarginRow | null>(null);
  const { visibleCount, loadMore } = useVisibleCount(queryUrl);

  function applyPreset(next: typeof preset) {
    setPreset(next);
    const t = todayStr();
    const d = new Date(t + 'T00:00:00');
    if (next === 'all') {
      setFrom('0000-01-01');
      setTo('9999-12-31');
    } else if (next === 'today') {
      setFrom(t);
      setTo(t);
    } else if (next === 'week') {
      const start = new Date(d);
      start.setDate(d.getDate() - 6);
      setFrom(start.toISOString().slice(0, 10));
      setTo(t);
    } else if (next === 'month') {
      setFrom(`${t.slice(0, 7)}-01`);
      setTo(t);
    } else if (next === 'year') {
      setFrom(`${t.slice(0, 4)}-01-01`);
      setTo(t);
    }
  }

  const load = useCallback(async () => {
    if (!api.peek<MarginSummary>(queryUrl)) setLoading(true);
    try {
      const res = await api.get<MarginSummary>(queryUrl);
      setData(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading margin report', 'error');
    } finally {
      setLoading(false);
    }
  }, [queryUrl, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  const kpis: [string, string | number][] = data
    ? [
        ['Invoices', data.invoiceCount],
        ['Net Revenue', formatRupees(data.totalRevenue)],
        ['Total Profit', formatRupees(data.totalProfit)],
        ['Avg Margin', `${data.avgMargin.toFixed(1)}%`],
      ]
    : [];
  const tables = data
    ? [
        {
          head: ['Invoice', 'Date', 'Customer', 'Revenue', 'Cost', 'Profit', 'Margin %'],
          rows: data.rows.map((r) => [
            r.invoice.invoice_no,
            fmtDate(r.invoice.invoice_date),
            r.customerName,
            formatRupees(r.revenue),
            formatRupees(r.totalCost),
            formatRupees(r.profit),
            `${r.margin.toFixed(1)}%`,
          ]),
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Invoice Margin"
        subtitle="Per-invoice profit with proportional discount adjustment"
        actions={
          <ReportActions
            onPrint={() => printReport(settings, 'Margin Report', kpis, tables)}
            onPdf={() => downloadPdfReport(settings, 'Margin Report', kpis, tables)}
          />
        }
      />

      <Card className="flex flex-col gap-3">
        <div className="flex gap-1.5 flex-wrap">
          {(['all', 'today', 'week', 'month', 'year', 'custom'] as const).map((p) => (
            <Button
              key={p}
              size="sm"
              variant={preset === p ? 'primary' : 'ghost'}
              onClick={() => applyPreset(p)}
            >
              {p === 'all' ? 'All Time' : p.charAt(0).toUpperCase() + p.slice(1)}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {preset === 'custom' && (
            <>
              <div>
                <Label>From</Label>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div>
                <Label>To</Label>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            </>
          )}
          <div>
            <Label>Sort by</Label>
            <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="date-desc">Newest first</option>
              <option value="date">Oldest first</option>
              <option value="margin-desc">Margin (high first)</option>
              <option value="margin">Margin (low first)</option>
              <option value="profit-desc">Profit (high first)</option>
              <option value="revenue-desc">Revenue (high first)</option>
            </Select>
          </div>
        </div>
      </Card>

      {loading ? (
        <LoadingState label="Calculating invoice margins..." />
      ) : !data ? null : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label="Net Revenue"
              value={formatRupees(data.totalRevenue)}
              darkValueClass="dark:text-sky-400"
            />
            <KpiCard
              label="Total Cost"
              value={formatRupees(data.totalCost)}
              darkValueClass="dark:text-amber-400"
            />
            <KpiCard
              label="Total Profit"
              value={formatRupees(data.totalProfit)}
              darkValueClass={data.totalProfit >= 0 ? 'dark:text-emerald-400' : 'dark:text-red-400'}
            />
            <KpiCard
              label="Avg Margin"
              value={`${data.avgMargin.toFixed(1)}%`}
              darkValueClass={data.avgMargin >= 0 ? 'dark:text-emerald-400' : 'dark:text-red-400'}
            />
          </div>

          <Card className="p-0 overflow-hidden">
            {data.rows.length === 0 ? (
              <EmptyState title="No invoices match this period" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="text-left px-4 py-3 font-medium">Invoice #</th>
                      <th className="text-left px-4 py-3 font-medium">Date</th>
                      <th className="text-left px-4 py-3 font-medium">Customer</th>
                      <th className="text-right px-4 py-3 font-medium">Net Revenue</th>
                      <th className="text-right px-4 py-3 font-medium">Cost</th>
                      <th className="text-right px-4 py-3 font-medium">Profit</th>
                      <th className="text-right px-4 py-3 font-medium">Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {data.rows.slice(0, visibleCount).map((r) => (
                      <tr
                        key={r.invoice.id}
                        onClick={() => setSelected(r)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400">
                          {r.invoice.invoice_no}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {fmtDate(r.invoice.invoice_date)}
                        </td>
                        <td className="px-4 py-3">{r.customerName}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupees(r.revenue)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {formatRupees(r.totalCost)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                            r.profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatRupees(r.profit)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">{r.margin.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <LoadMoreBar
                  shown={visibleCount}
                  total={data.rows.length}
                  label="invoices"
                  onLoadMore={loadMore}
                />
              </div>
            )}
          </Card>
        </>
      )}

      <Modal
        open={Boolean(selected)}
        title={selected ? `Breakdown — ${selected.invoice.invoice_no}` : ''}
        onClose={() => setSelected(null)}
        maxWidth="max-w-3xl"
      >
        {selected && (
          <div className="flex flex-col gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {selected.customerName} · {fmtDate(selected.invoice.invoice_date)} · Discount:{' '}
              {formatRupees(selected.invoice.discount)}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="text-left px-3 py-2">Item</th>
                    <th className="text-right px-3 py-2">Base Qty</th>
                    <th className="text-right px-3 py-2">Net Rev</th>
                    <th className="text-right px-3 py-2">Cost</th>
                    <th className="text-right px-3 py-2">Profit</th>
                    <th className="text-right px-3 py-2">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {selected.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium">{productLineLabel(it.item)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {it.baseQty} {it.unit}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatRupees(it.netRevenue)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatRupees(it.cost)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                          it.profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatRupees(it.profit)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{it.margin.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
