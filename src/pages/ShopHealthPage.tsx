import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Chart, ChartConfiguration, Plugin, ScriptableContext } from 'chart.js';
import { Activity, BarChart3 } from 'lucide-react';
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

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatCompactRupee(value: number): string {
  const n = Math.abs(Number(value || 0));
  const sign = value < 0 ? '-' : '';
  if (n >= 10_000_000) return `${sign}₹${(n / 10_000_000).toFixed(n % 10_000_000 === 0 ? 0 : 1)}Cr`;
  if (n >= 100_000) return `${sign}₹${(n / 100_000).toFixed(n % 100_000 === 0 ? 0 : 1)}L`;
  if (n >= 1_000) return `${sign}₹${(n / 1_000).toFixed(n >= 10_000 || n % 1_000 === 0 ? 0 : 1)}k`;
  return `${sign}₹${n.toLocaleString('en-IN')}`;
}

function fmtMonthShort(raw: string): string {
  const m = String(raw || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return raw;
  const idx = parseInt(m[2], 10) - 1;
  return `${MONTH_NAMES[idx] || m[2]} '${m[1].slice(2)}`;
}

function fmtMonthFull(raw: string): string {
  const m = String(raw || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return raw;
  const idx = parseInt(m[2], 10) - 1;
  return `${FULL_MONTH_NAMES[idx] || m[2]} ${m[1]}`;
}

function createCrosshairPlugin(isDark: boolean): Plugin {
  return {
    id: 'kbHealthCrosshair',
    afterDatasetsDraw(chart: Chart) {
      const active = chart.tooltip?.getActiveElements?.() || [];
      if (!active.length) return;
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      const x = active[0].element.x;
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = isDark ? 'rgba(52, 211, 153, 0.42)' : 'rgba(6, 95, 70, 0.25)';
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    },
  };
}

function createLineGlowPlugin(isDark: boolean): Plugin {
  return {
    id: 'kbHealthLineGlow',
    beforeDatasetDraw(chart: Chart) {
      if ((chart.config as ChartConfiguration).type !== 'line') return;
      const { ctx } = chart;
      ctx.save();
      ctx.shadowColor = isDark ? 'rgba(52, 211, 153, 0.28)' : 'rgba(4, 120, 87, 0.16)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 4;
    },
    afterDatasetDraw(chart: Chart) {
      if ((chart.config as ChartConfiguration).type !== 'line') return;
      chart.ctx.restore();
    },
  };
}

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
  const [chartType, setChartType] = useState<'area' | 'bar'>('bar');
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
  const tickColor = isDark ? '#8ba396' : '#64748b';
  const gridColor = isDark ? 'rgba(52,211,153,0.08)' : 'rgba(6,78,59,0.07)';

  const trendSummary = useMemo(() => {
    const rows = data?.trend || [];
    const salesTotal = rows.reduce((s, t) => s + Number(t.sales || 0), 0);
    const purchasesTotal = rows.reduce((s, t) => s + Number(t.purchases || 0), 0);
    const expensesTotal = rows.reduce((s, t) => s + Number(t.expenses || 0), 0);
    return {
      rows,
      labels: rows.map((t) => fmtMonthShort(t.month)),
      fullLabels: rows.map((t) => fmtMonthFull(t.month)),
      sales: rows.map((t) => Number(t.sales || 0)),
      purchases: rows.map((t) => Number(t.purchases || 0)),
      expenses: rows.map((t) => Number(t.expenses || 0)),
      salesTotal,
      purchasesTotal,
      expensesTotal,
      netTotal: salesTotal - purchasesTotal - expensesTotal,
      hasActivity: salesTotal > 0 || purchasesTotal > 0 || expensesTotal > 0,
    };
  }, [data]);

  const chartConfig = useMemo<ChartConfiguration<'bar' | 'line'> | null>(() => {
    if (!data) return null;
    const isSparse = trendSummary.rows.length <= 2;
    const isSinglePoint = trendSummary.rows.length === 1;
    const maxVal = Math.max(0, ...trendSummary.sales, ...trendSummary.purchases, ...trendSummary.expenses);
    const salesColor = isDark ? '#34d399' : '#047857';
    const purchaseColor = isDark ? '#fbbf24' : '#d97706';
    const expenseColor = isDark ? '#f87171' : '#dc2626';
    const crosshairPlugin = createCrosshairPlugin(isDark);
    const glowPlugin = createLineGlowPlugin(isDark);

    const tooltip = {
      enabled: true,
      backgroundColor: isDark ? 'rgba(11, 24, 18, 0.96)' : 'rgba(6, 46, 36, 0.95)',
      titleColor: '#ecfdf5',
      bodyColor: '#ffffff',
      footerColor: '#a7f3d0',
      borderColor: isDark ? 'rgba(52, 211, 153, 0.25)' : 'rgba(255, 255, 255, 0.1)',
      borderWidth: 1,
      padding: 12,
      cornerRadius: 10,
      titleFont: { size: 11, weight: 'normal' as const },
      bodyFont: { size: 12, weight: 'bold' as const },
      footerFont: { size: 11, weight: 'normal' as const },
      callbacks: {
        title: (items: { dataIndex: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0;
          return trendSummary.fullLabels[idx] || trendSummary.labels[idx] || '';
        },
        label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
          ` ${ctx.dataset.label || ''}: ${formatRupees(ctx.parsed.y || 0)}`,
        footer: (items: { dataIndex: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0;
          const net =
            (trendSummary.sales[idx] || 0) -
            (trendSummary.purchases[idx] || 0) -
            (trendSummary.expenses[idx] || 0);
          return `Net: ${net >= 0 ? '+' : ''}${formatRupees(net)}`;
        },
      },
    };

    const scales = {
      x: {
        offset: isSparse,
        border: { display: false },
        ticks: {
          color: tickColor,
          font: { size: 11, family: '"Plus Jakarta Sans", system-ui, sans-serif' },
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 12,
          padding: 6,
        },
        grid: { display: false },
      },
      y: {
        beginAtZero: true,
        suggestedMax: maxVal === 0 ? 1000 : maxVal * 1.18,
        border: { display: false },
        ticks: {
          color: tickColor,
          font: { size: 11, family: '"Plus Jakarta Sans", system-ui, sans-serif' },
          maxTicksLimit: 5,
          padding: 8,
          callback: (v: string | number) => formatCompactRupee(Number(v)),
        },
        grid: { color: gridColor, tickLength: 0 },
      },
    };

    const makeBarGrad = (top: string, bottom: string) => (ctx: ScriptableContext<'bar'>) => {
      const { ctx: c, chartArea } = ctx.chart;
      if (!chartArea) return top;
      const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
      g.addColorStop(0, top);
      g.addColorStop(1, bottom);
      return g;
    };

    if (chartType === 'bar') {
      return {
        type: 'bar',
        data: {
          labels: trendSummary.labels,
          datasets: [
            {
              label: 'Sales',
              data: trendSummary.sales,
              backgroundColor: makeBarGrad(
                salesColor,
                isDark ? 'rgba(16,185,129,0.24)' : 'rgba(4,120,87,0.26)'
              ),
              hoverBackgroundColor: isDark ? '#6ee7b7' : '#065f46',
              borderRadius: { topLeft: 8, topRight: 8, bottomLeft: 2, bottomRight: 2 },
              borderSkipped: false,
              maxBarThickness: isSinglePoint ? 44 : 28,
            },
            {
              label: 'Purchases',
              data: trendSummary.purchases,
              backgroundColor: makeBarGrad(
                purchaseColor,
                isDark ? 'rgba(251,191,36,0.22)' : 'rgba(217,119,6,0.24)'
              ),
              hoverBackgroundColor: isDark ? '#fcd34d' : '#b45309',
              borderRadius: { topLeft: 8, topRight: 8, bottomLeft: 2, bottomRight: 2 },
              borderSkipped: false,
              maxBarThickness: isSinglePoint ? 44 : 28,
            },
            {
              label: 'Expenses',
              data: trendSummary.expenses,
              backgroundColor: makeBarGrad(
                expenseColor,
                isDark ? 'rgba(248,113,113,0.22)' : 'rgba(220,38,38,0.22)'
              ),
              hoverBackgroundColor: isDark ? '#fca5a5' : '#b91c1c',
              borderRadius: { topLeft: 8, topRight: 8, bottomLeft: 2, bottomRight: 2 },
              borderSkipped: false,
              maxBarThickness: isSinglePoint ? 44 : 28,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          animation: {
            duration: 680,
            easing: 'easeOutQuart',
            delay: (ctx) => (ctx.type === 'data' && ctx.mode === 'default' ? ctx.dataIndex * 32 : 0),
          },
          plugins: { legend: { display: false }, tooltip },
          scales,
        },
        plugins: [crosshairPlugin],
      };
    }

    const makeAreaGrad = (top: string, bottom: string) => (ctx: ScriptableContext<'line'>) => {
      const { ctx: c, chartArea } = ctx.chart;
      if (!chartArea) return top;
      const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
      g.addColorStop(0, top);
      g.addColorStop(1, bottom);
      return g;
    };

    return {
      type: 'line',
      data: {
        labels: trendSummary.labels,
        datasets: [
          {
            label: 'Sales',
            data: trendSummary.sales,
            borderColor: salesColor,
            backgroundColor: makeAreaGrad(
              isDark ? 'rgba(52,211,153,0.28)' : 'rgba(4,120,87,0.22)',
              'rgba(4,120,87,0)'
            ),
            fill: true,
            tension: 0.42,
            borderWidth: 2.6,
            pointRadius: isSinglePoint ? 6 : 3.25,
            pointHoverRadius: isSinglePoint ? 8 : 6,
            pointBackgroundColor: isDark ? '#0f1813' : '#ffffff',
            pointBorderColor: salesColor,
            pointBorderWidth: 2,
          },
          {
            label: 'Purchases',
            data: trendSummary.purchases,
            borderColor: purchaseColor,
            backgroundColor: makeAreaGrad(
              isDark ? 'rgba(251,191,36,0.2)' : 'rgba(217,119,6,0.14)',
              'rgba(217,119,6,0)'
            ),
            fill: true,
            tension: 0.42,
            borderWidth: 2.2,
            borderDash: [5, 4],
            pointRadius: isSinglePoint ? 5.5 : 2.75,
            pointHoverRadius: isSinglePoint ? 7.5 : 5.5,
            pointBackgroundColor: isDark ? '#0f1813' : '#ffffff',
            pointBorderColor: purchaseColor,
            pointBorderWidth: 2,
          },
          {
            label: 'Expenses',
            data: trendSummary.expenses,
            borderColor: expenseColor,
            backgroundColor: makeAreaGrad(
              isDark ? 'rgba(248,113,113,0.18)' : 'rgba(220,38,38,0.12)',
              'rgba(220,38,38,0)'
            ),
            fill: true,
            tension: 0.42,
            borderWidth: 2,
            pointRadius: isSinglePoint ? 5 : 2.5,
            pointHoverRadius: isSinglePoint ? 7 : 5,
            pointBackgroundColor: isDark ? '#0f1813' : '#ffffff',
            pointBorderColor: expenseColor,
            pointBorderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        animation: { duration: 780, easing: 'easeOutQuart' },
        animations: {
          y: {
            duration: 780,
            easing: 'easeOutQuart',
            from: (ctx) => {
              if (ctx.type === 'data' && ctx.mode === 'default') {
                const scale = ctx.chart.scales?.y;
                return scale ? scale.bottom : 240;
              }
              return undefined;
            },
          },
        },
        plugins: { legend: { display: false }, tooltip },
        scales,
      },
      plugins: [crosshairPlugin, glowPlugin],
    };
  }, [data, trendSummary, chartType, isDark, tickColor, gridColor]);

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

          <Card className="flex flex-col gap-4 overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100">
                  Monthly Trend
                </h2>
                <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                  Sales, purchases &amp; expenses · {fmtDate(data.from)} – {fmtDate(data.to)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <div className="hidden md:flex items-center gap-3 mr-2 text-xs text-slate-600 dark:text-neutral-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                    Sales
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-600 dark:bg-amber-400" />
                    Purchases
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-600 dark:bg-red-400" />
                    Expenses
                  </span>
                </div>
                <div className="inline-flex items-center p-1 rounded-xl bg-[#eff5ec] dark:bg-neutral-900 border border-emerald-950/6 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setChartType('area')}
                    title="Area chart"
                    aria-label="Area chart"
                    className={`p-1.5 rounded-lg transition-all duration-200 cursor-pointer ${
                      chartType === 'area'
                        ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-[0_1px_3px_rgba(6,78,59,0.12)] dark:shadow-none'
                        : 'text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartType('bar')}
                    title="Bar chart"
                    aria-label="Bar chart"
                    className={`p-1.5 rounded-lg transition-all duration-200 cursor-pointer ${
                      chartType === 'bar'
                        ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-[0_1px_3px_rgba(6,78,59,0.12)] dark:shadow-none'
                        : 'text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" strokeWidth={2.2} />
                  </button>
                </div>
              </div>
            </div>

            {/* Inline summary strip matching Dashboard Sales trend */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-3.5 py-2.5 rounded-xl bg-[#f4f8f2] dark:bg-neutral-900/70 border border-emerald-950/5 dark:border-neutral-800/80">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                  Sales
                </div>
                <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-emerald-800 dark:text-emerald-400 truncate mt-0.5">
                  {formatRupees(trendSummary.salesTotal)}
                </div>
              </div>
              <div className="min-w-0 border-l border-emerald-950/8 dark:border-neutral-800 pl-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                  Purchases
                </div>
                <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-amber-700 dark:text-amber-400 truncate mt-0.5">
                  {formatRupees(trendSummary.purchasesTotal)}
                </div>
              </div>
              <div className="min-w-0 sm:border-l sm:border-emerald-950/8 dark:sm:border-neutral-800 sm:pl-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                  Expenses
                </div>
                <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-red-600 dark:text-red-400 truncate mt-0.5">
                  {formatRupees(trendSummary.expensesTotal)}
                </div>
              </div>
              <div className="min-w-0 border-l border-emerald-950/8 dark:border-neutral-800 pl-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                  Net
                </div>
                <div
                  className={`font-mono tabular-nums text-sm sm:text-base font-bold truncate mt-0.5 ${
                    trendSummary.netTotal >= 0
                      ? 'text-slate-900 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {trendSummary.netTotal >= 0 ? '+' : ''}
                  {formatRupees(trendSummary.netTotal)}
                </div>
              </div>
            </div>

            <div className="relative h-72">
              {chartConfig && (
                <div key={`health-${chartType}-${theme}-${preset}`} className="kb-chart-enter h-full w-full">
                  <ChartCanvas id="health-chart" config={chartConfig} className="h-full" />
                </div>
              )}
              {!trendSummary.hasActivity && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/85 dark:bg-[#132019]/90 border border-emerald-950/8 dark:border-emerald-900/50 text-xs font-medium text-slate-500 dark:text-neutral-400 backdrop-blur-sm shadow-sm">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    No sales, purchase, or expense activity in this range yet
                  </div>
                </div>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
