import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, todayStr } from '../shared/formatters.ts';
import type { DateRangePreset, ShopHealthResponse } from '../shared/types.ts';
import {
  Button,
  Card,
  Input,
  KpiCard,
  Label,
  LoadingState,
  PageHeader,
  ReportActions,
} from '../components/ui/Primitives.tsx';
import { ChartCanvas } from '../components/ui/ChartCanvas.tsx';

function deltaPct(curr: number, prev?: number): string | null {
  if (prev === undefined || prev === 0) return null;
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% vs prev`;
}

export function ShopHealthPage() {
  const { settings, theme, toast } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const [preset, setPreset] = useState<DateRangePreset>('month');
  const [customFrom, setCustomFrom] = useState(`${todayStr().slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(todayStr());
  const [includeSupplierDue, setIncludeSupplierDue] = useState(true);
  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');
  const [data, setData] = useState<ShopHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        preset,
        includeSupplierDue: String(includeSupplierDue),
        season: selectedSeason,
      });
      if (preset === 'custom') {
        qs.set('from', customFrom);
        qs.set('to', customTo);
      }
      const res = await api.get<ShopHealthResponse>(`/api/shop-health?${qs.toString()}`);
      setData(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading shop health', 'error');
    } finally {
      setLoading(false);
    }
  }, [preset, customFrom, customTo, includeSupplierDue, selectedSeason, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  const isDark = theme === 'dark';
  const tickColor = isDark ? '#94a3b8' : '#475569';
  const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)';

  const chartConfig = useMemo<ChartConfiguration<'bar' | 'line'> | null>(() => {
    if (!data) return null;
    return {
      type: chartType,
      data: {
        labels: data.trend.map((t) => t.month),
        datasets: [
          { label: 'Sales', data: data.trend.map((t) => t.sales), backgroundColor: '#15803d', borderColor: '#15803d', tension: 0.3 },
          { label: 'Purchases', data: data.trend.map((t) => t.purchases), backgroundColor: '#d97706', borderColor: '#d97706', tension: 0.3 },
          { label: 'Expenses', data: data.trend.map((t) => t.expenses), backgroundColor: '#dc2626', borderColor: '#dc2626', tension: 0.3 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tickColor } } },
        scales: {
          x: { ticks: { color: tickColor }, grid: { color: gridColor } },
          y: { ticks: { color: tickColor }, grid: { color: gridColor } },
        },
      },
    };
  }, [data, chartType, tickColor, gridColor]);

  const kpis: [string, string | number][] = data
    ? [
        ['Net Sales', formatRupees(data.current.netSales)],
        ['Purchases', formatRupees(data.current.totalPurchases)],
        ['Expenses', formatRupees(data.current.totalExpenses)],
        ['Net Profit', formatRupees(data.current.profit)],
      ]
    : [];
  const tables = data
    ? [
        {
          head: ['Metric', 'Amount'],
          rows: [
            ['Gross Sales', formatRupees(data.current.grossSales)],
            ['Returns', formatRupees(data.current.totalReturns)],
            ['Net Sales', formatRupees(data.current.netSales)],
            ['Purchases', formatRupees(data.current.totalPurchases)],
            ['Expenses', formatRupees(data.current.totalExpenses)],
            ['Customer Due (Live)', formatRupees(data.current.customerDue)],
            ['Supplier Due (Live)', formatRupees(data.current.supplierDue)],
            ['Stock Value (Live)', formatRupees(data.current.stockValue)],
            ['Estimated Profit', formatRupees(data.current.profit)],
          ],
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Shop Health"
        subtitle={data ? `${fmtDate(data.from)} to ${fmtDate(data.to)}` : 'Overall business snapshot'}
        actions={
          <ReportActions
            onPrint={() => printReport(settings, 'Shop Health Report', kpis, tables, ['health-chart'])}
            onPdf={() => downloadPdfReport(settings, 'Shop Health Report', kpis, tables, ['health-chart'])}
          />
        }
      />

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1.5 flex-wrap">
            {(['all', 'today', 'week', 'month', 'year', 'custom'] as DateRangePreset[]).map((p) => (
              <Button
                key={p}
                size="sm"
                variant={preset === p ? 'primary' : 'ghost'}
                onClick={() => setPreset(p)}
              >
                {p === 'all' ? 'All Time' : p.charAt(0).toUpperCase() + p.slice(1)}
              </Button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSupplierDue}
              onChange={(e) => setIncludeSupplierDue(e.target.checked)}
            />
            Include Supplier Due in Profit
          </label>
        </div>

        {preset === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
            <div>
              <Label>From</Label>
              <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </div>
            <div>
              <Label>To</Label>
              <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          </div>
        )}
      </Card>

      {loading ? (
        <LoadingState label="Evaluating shop health..." />
      ) : !data ? null : (
        <>
          <KpiCard
            size="lg"
            label={
              data.current.profit >= 0
                ? 'Estimated Net Profit'
                : 'Net Deficit (Need more sales to break even)'
            }
            value={formatRupees(data.current.profit)}
            sub={`Margin: ${data.current.margin.toFixed(1)}% · ${data.current.invoiceCount} invoices`}
            darkValueClass={data.current.profit >= 0 ? 'dark:text-emerald-400' : 'dark:text-red-400'}
            aside={
              data.current.profit < 0 ? (
                <div className="text-xs text-emerald-50/90 dark:text-red-400 max-w-xs">
                  Generate {formatRupees(Math.abs(data.current.profit))} more in net margin to break even for this period.
                </div>
              ) : undefined
            }
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            {[
              { label: 'Net Sales', value: data.current.netSales, prev: data.previous?.netSales, darkColor: 'dark:text-emerald-400' },
              { label: 'Purchases', value: data.current.totalPurchases, prev: data.previous?.totalPurchases, darkColor: 'dark:text-amber-400' },
              { label: 'Expenses', value: data.current.totalExpenses, prev: data.previous?.totalExpenses, darkColor: 'dark:text-red-400' },
              { label: 'Customer Due · LIVE', value: data.current.customerDue, darkColor: 'dark:text-rose-400' },
              { label: 'Supplier Due · LIVE', value: data.current.supplierDue, darkColor: 'dark:text-amber-400' },
              { label: 'Stock Value · LIVE', value: data.current.stockValue, darkColor: 'dark:text-sky-400' },
            ].map((m) => (
              <KpiCard
                key={m.label}
                label={m.label}
                value={formatRupees(m.value)}
                sub={deltaPct(m.value, m.prev) || undefined}
                darkValueClass={m.darkColor}
              />
            ))}
          </div>

          <Card>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display font-semibold text-sm">Monthly Trend</h2>
              <div className="flex gap-1">
                <Button size="sm" variant={chartType === 'bar' ? 'primary' : 'ghost'} onClick={() => setChartType('bar')}>
                  Bar
                </Button>
                <Button size="sm" variant={chartType === 'line' ? 'primary' : 'ghost'} onClick={() => setChartType('line')}>
                  Line
                </Button>
              </div>
            </div>
            {chartConfig && <ChartCanvas id="health-chart" config={chartConfig} className="h-72" />}
          </Card>
        </>
      )}
    </div>
  );
}
