import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Chart, ChartConfiguration, Plugin, ScriptableContext } from 'chart.js';
import {
  Activity,
  BarChart3,
  ClockAlert,
  IndianRupee,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { formatRupees, todayStr } from '../shared/formatters.ts';
import type { AnalyticsResponse } from '../shared/types.ts';
import { Card, KpiCard, LoadingState, PageHeader, ReportActions } from '../components/ui/Primitives.tsx';
import { ChartCanvas } from '../components/ui/ChartCanvas.tsx';

const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type TrendRange = '30d' | '12m';
type ChartStyle = 'area' | 'bar';

function formatCompactRupee(value: number): string {
  const n = Math.abs(Number(value || 0));
  const sign = value < 0 ? '-' : '';
  if (n >= 10_000_000) return `${sign}₹${(n / 10_000_000).toFixed(n % 10_000_000 === 0 ? 0 : 1)}Cr`;
  if (n >= 100_000) return `${sign}₹${(n / 100_000).toFixed(n % 100_000 === 0 ? 0 : 1)}L`;
  if (n >= 1_000) return `${sign}₹${(n / 1_000).toFixed(n >= 10_000 || n % 1_000 === 0 ? 0 : 1)}k`;
  return `${sign}₹${n.toLocaleString('en-IN')}`;
}

function createCrosshairPlugin(isDark: boolean): Plugin {
  return {
    id: 'kbAnalyticsCrosshair',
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
      ctx.strokeStyle = isDark ? 'rgba(52, 211, 153, 0.4)' : 'rgba(6, 95, 70, 0.25)';
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      // Soft outer halo on line chart
      if ((chart.config as ChartConfiguration).type === 'line') {
        const y = active[0].element.y;
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? 'rgba(52, 211, 153, 0.16)' : 'rgba(4, 120, 87, 0.12)';
        ctx.fill();
      }
      ctx.restore();
    },
  };
}

function createLineGlowPlugin(isDark: boolean): Plugin {
  return {
    id: 'kbAnalyticsLineGlow',
    beforeDatasetDraw(chart: Chart) {
      if ((chart.config as ChartConfiguration).type !== 'line') return;
      const { ctx } = chart;
      ctx.save();
      ctx.shadowColor = isDark ? 'rgba(52, 211, 153, 0.3)' : 'rgba(4, 120, 87, 0.18)';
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

export function AnalyticsPage() {
  const { settings, theme, toast } = useApp();
  const { seasons, selectedSeason, seasonVersion } = useSeason();
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<TrendRange>('30d');
  const [chartStyle, setChartStyle] = useState<ChartStyle>('area');

  const activeSeasonObj = useMemo(
    () => (selectedSeason !== 'all' && selectedSeason !== 'unassigned' ? seasons.find((s) => s.id === selectedSeason) || null : null),
    [seasons, selectedSeason]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<AnalyticsResponse>(`/api/analytics?season=${encodeURIComponent(selectedSeason)}`);
      setData(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading analytics', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedSeason, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  const isDark = theme === 'dark';
  const tickColor = isDark ? '#8ba396' : '#64748b';
  const gridColor = isDark ? 'rgba(52,211,153,0.08)' : 'rgba(6,78,59,0.07)';

  const series = useMemo(() => {
    if (!data) {
      return {
        labels: [] as string[],
        sales: [] as number[],
        purchase: [] as number[],
        hasActivity: false,
        subtitle: 'Daily activity over the last 30 days',
        salesTotal: 0,
        purchaseTotal: 0,
        netTotal: 0,
        peakValue: 0,
        peakLabel: '',
      };
    }

    const finalize = (labels: string[], sales: number[], purchase: number[], subtitle: string) => {
      const salesTotal = sales.reduce((s, v) => s + Number(v || 0), 0);
      const purchaseTotal = purchase.reduce((s, v) => s + Number(v || 0), 0);
      let peakValue = 0;
      let peakLabel = '';
      labels.forEach((lbl, idx) => {
        const val = Number(sales[idx] || 0);
        if (val > peakValue) {
          peakValue = val;
          peakLabel = lbl;
        }
      });
      return {
        labels,
        sales,
        purchase,
        hasActivity: salesTotal > 0 || purchaseTotal > 0,
        subtitle,
        salesTotal,
        purchaseTotal,
        netTotal: salesTotal - purchaseTotal,
        peakValue,
        peakLabel,
      };
    };

    if (range === '12m' && data.monthly12?.length) {
      return finalize(
        data.monthly12.map((m) => m.label),
        data.monthly12.map((m) => m.sales),
        data.monthly12.map((m) => m.purchase),
        'Monthly comparison over the last 12 months'
      );
    }

    // When a specific season is active, scope daily chart to that season's date window instead of 29 empty days
    if (activeSeasonObj) {
      const map = new Map<string, { sales: number; purchase: number }>();
      for (const row of data.daily || []) {
        map.set(row.date, { sales: row.sales, purchase: row.purchase });
      }
      const dates = Array.from(map.keys()).sort();
      const startIso = (activeSeasonObj.started_at || '').slice(0, 10) || dates[0] || todayStr();
      const rawEnd =
        activeSeasonObj.status === 'ended' && activeSeasonObj.ended_at
          ? activeSeasonObj.ended_at.slice(0, 10)
          : todayStr() > (dates[dates.length - 1] || startIso)
            ? todayStr()
            : dates[dates.length - 1] || startIso;
      const endIso = rawEnd >= startIso ? rawEnd : startIso;
      const [sy, sm, sd] = startIso.split('-').map((n) => parseInt(n, 10));
      const [ey, em, ed] = endIso.split('-').map((n) => parseInt(n, 10));
      const startObj = new Date(sy, (sm || 1) - 1, sd || 1);
      const endObj = new Date(ey, (em || 1) - 1, ed || 1);
      const dayCount = Math.min(366, Math.max(1, Math.round((endObj.getTime() - startObj.getTime()) / 86_400_000) + 1));
      const spansYear = startIso.slice(0, 4) !== endIso.slice(0, 4);
      const labels: string[] = [];
      const sales: number[] = [];
      const purchase: number[] = [];
      for (let i = 0; i < dayCount; i++) {
        const d = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate() + i);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const label = spansYear
          ? `${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`
          : `${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]}`;
        const entry = map.get(iso);
        labels.push(label);
        sales.push(entry ? entry.sales : 0);
        purchase.push(entry ? entry.purchase : 0);
      }
      const sub =
        dayCount === 1
          ? `${activeSeasonObj.name} · ${labels[0]} ${startIso.slice(0, 4)} (Day 1)`
          : `${activeSeasonObj.name} · ${dayCount} days`;
      return finalize(labels, sales, purchase, sub);
    }

    const windowRows = data.dailyWindow?.length
      ? data.dailyWindow
      : data.daily.map((d) => ({ ...d, label: d.date.slice(5) }));
    return finalize(
      windowRows.map((d) => d.label),
      windowRows.map((d) => d.sales),
      windowRows.map((d) => d.purchase),
      'Daily activity over the last 30 days'
    );
  }, [data, range, activeSeasonObj]);

  const monthlySeries = useMemo(() => {
    if (!data) return { labels: [], sales: [], purchase: [], hasActivity: false };
    const rows = data.monthly12?.length
      ? data.monthly12
      : data.monthly.map((m) => ({ ...m, label: m.month }));
    const sales = rows.map((m) => m.sales);
    const purchase = rows.map((m) => m.purchase);
    return {
      labels: rows.map((m) => m.label),
      sales,
      purchase,
      hasActivity: sales.some((v) => v > 0) || purchase.some((v) => v > 0),
    };
  }, [data]);

  const comparisonConfig = useMemo<ChartConfiguration<'line' | 'bar'>>(() => {
    const isSparse = series.labels.length <= 2;
    const isSinglePoint = series.labels.length === 1;
    const maxVal = Math.max(0, ...series.sales, ...series.purchase);
    const salesColor = isDark ? '#34d399' : '#047857';
    const purchaseColor = isDark ? '#fbbf24' : '#d97706';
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
        label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
          ` ${ctx.dataset.label || ''}: ${formatRupees(ctx.parsed.y || 0)}`,
        footer: (items: { dataIndex: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0;
          const diff = (series.sales[idx] || 0) - (series.purchase[idx] || 0);
          return `Net: ${diff >= 0 ? '+' : ''}${formatRupees(diff)}`;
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
          maxTicksLimit: range === '30d' ? 10 : 12,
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

    if (chartStyle === 'bar') {
      return {
        type: 'bar',
        data: {
          labels: series.labels,
          datasets: [
            {
              label: 'Sales',
              data: series.sales,
              backgroundColor: (ctx: ScriptableContext<'bar'>) => {
                const { ctx: c, chartArea } = ctx.chart;
                if (!chartArea) return salesColor;
                const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                g.addColorStop(0, salesColor);
                g.addColorStop(1, isDark ? 'rgba(16,185,129,0.24)' : 'rgba(4,120,87,0.26)');
                return g;
              },
              hoverBackgroundColor: isDark ? '#6ee7b7' : '#065f46',
              borderRadius: { topLeft: 8, topRight: 8, bottomLeft: 2, bottomRight: 2 },
              borderSkipped: false,
              maxBarThickness: isSinglePoint ? 48 : 28,
            },
            {
              label: 'Purchases',
              data: series.purchase,
              backgroundColor: (ctx: ScriptableContext<'bar'>) => {
                const { ctx: c, chartArea } = ctx.chart;
                if (!chartArea) return purchaseColor;
                const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                g.addColorStop(0, purchaseColor);
                g.addColorStop(1, isDark ? 'rgba(251,191,36,0.22)' : 'rgba(217,119,6,0.24)');
                return g;
              },
              hoverBackgroundColor: isDark ? '#fcd34d' : '#b45309',
              borderRadius: { topLeft: 8, topRight: 8, bottomLeft: 2, bottomRight: 2 },
              borderSkipped: false,
              maxBarThickness: isSinglePoint ? 48 : 28,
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
            delay: (ctx) => (ctx.type === 'data' && ctx.mode === 'default' ? ctx.dataIndex * 24 : 0),
          },
          plugins: { legend: { display: false }, tooltip },
          scales,
        },
        plugins: [crosshairPlugin],
      };
    }

    return {
      type: 'line',
      data: {
        labels: series.labels,
        datasets: [
          {
            label: 'Sales',
            data: series.sales,
            borderColor: salesColor,
            backgroundColor: (ctx: ScriptableContext<'line'>) => {
              const { ctx: c, chartArea } = ctx.chart;
              if (!chartArea) return isDark ? 'rgba(52,211,153,0.14)' : 'rgba(4,120,87,0.12)';
              const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              g.addColorStop(0, isDark ? 'rgba(52,211,153,0.28)' : 'rgba(4,120,87,0.22)');
              g.addColorStop(1, 'rgba(4,120,87,0)');
              return g;
            },
            fill: true,
            tension: 0.42,
            borderWidth: 2.6,
            pointRadius: isSinglePoint ? 6 : range === '30d' && !activeSeasonObj ? 2 : 3.25,
            pointHoverRadius: isSinglePoint ? 8 : 6,
            pointBackgroundColor: isDark ? '#0f1813' : '#ffffff',
            pointBorderColor: salesColor,
            pointBorderWidth: 2,
          },
          {
            label: 'Purchases',
            data: series.purchase,
            borderColor: purchaseColor,
            backgroundColor: (ctx: ScriptableContext<'line'>) => {
              const { ctx: c, chartArea } = ctx.chart;
              if (!chartArea) return 'rgba(217,119,6,0.08)';
              const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              g.addColorStop(0, isDark ? 'rgba(251,191,36,0.22)' : 'rgba(217,119,6,0.16)');
              g.addColorStop(1, 'rgba(217,119,6,0)');
              return g;
            },
            fill: true,
            tension: 0.42,
            borderWidth: 2.2,
            borderDash: [5, 4],
            pointRadius: isSinglePoint ? 5.5 : range === '30d' && !activeSeasonObj ? 1.5 : 2.75,
            pointHoverRadius: isSinglePoint ? 7.5 : 5.5,
            pointBackgroundColor: isDark ? '#0f1813' : '#ffffff',
            pointBorderColor: purchaseColor,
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
                return scale ? scale.bottom : 260;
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
  }, [series, chartStyle, isDark, tickColor, gridColor, range, activeSeasonObj]);

  const monthlyConfig = useMemo<ChartConfiguration<'bar'>>(() => {
    const maxVal = Math.max(0, ...monthlySeries.sales, ...monthlySeries.purchase);
    return {
      type: 'bar',
      data: {
        labels: monthlySeries.labels,
        datasets: [
          {
            label: 'Sales',
            data: monthlySeries.sales,
            backgroundColor: (ctx: ScriptableContext<'bar'>) => {
              const { ctx: c, chartArea } = ctx.chart;
              if (!chartArea) return isDark ? '#34d399' : '#047857';
              const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              g.addColorStop(0, isDark ? '#34d399' : '#047857');
              g.addColorStop(1, isDark ? 'rgba(16,185,129,0.28)' : 'rgba(4,120,87,0.28)');
              return g;
            },
            borderRadius: { topLeft: 7, topRight: 7, bottomLeft: 2, bottomRight: 2 },
            borderSkipped: false,
            maxBarThickness: 24,
          },
          {
            label: 'Purchases',
            data: monthlySeries.purchase,
            backgroundColor: (ctx: ScriptableContext<'bar'>) => {
              const { ctx: c, chartArea } = ctx.chart;
              if (!chartArea) return isDark ? '#fbbf24' : '#d97706';
              const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              g.addColorStop(0, isDark ? '#fbbf24' : '#d97706');
              g.addColorStop(1, isDark ? 'rgba(251,191,36,0.25)' : 'rgba(217,119,6,0.25)');
              return g;
            },
            borderRadius: { topLeft: 7, topRight: 7, bottomLeft: 2, bottomRight: 2 },
            borderSkipped: false,
            maxBarThickness: 24,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        animation: {
          duration: 720,
          easing: 'easeOutQuart',
          delay: (ctx) => (ctx.type === 'data' && ctx.mode === 'default' ? ctx.dataIndex * 32 : 0),
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: isDark ? 'rgba(11,24,18,0.96)' : 'rgba(6,46,36,0.95)',
            titleColor: '#ecfdf5',
            bodyColor: '#ffffff',
            footerColor: '#a7f3d0',
            padding: 12,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${formatRupees(ctx.parsed.y || 0)}`,
              footer: (items) => {
                const idx = items[0]?.dataIndex ?? 0;
                const diff = (monthlySeries.sales[idx] || 0) - (monthlySeries.purchase[idx] || 0);
                return `Net: ${diff >= 0 ? '+' : ''}${formatRupees(diff)}`;
              },
            },
          },
        },
        scales: {
          x: {
            border: { display: false },
            ticks: { color: tickColor, font: { size: 11 }, maxRotation: 0, autoSkip: true },
            grid: { display: false },
          },
          y: {
            beginAtZero: true,
            suggestedMax: maxVal === 0 ? 1000 : maxVal * 1.18,
            border: { display: false },
            ticks: {
              color: tickColor,
              font: { size: 11 },
              maxTicksLimit: 5,
              callback: (v) => formatCompactRupee(Number(v)),
            },
            grid: { color: gridColor, tickLength: 0 },
          },
        },
      },
    };
  }, [monthlySeries, isDark, tickColor, gridColor]);

  const paidDueConfig = useMemo<ChartConfiguration<'doughnut'> | null>(() => {
    if (!data) return null;
    const paid = Math.max(0, data.paidTotal);
    const due = Math.max(0, data.dueTotal);
    const hasSplit = paid > 0 || due > 0;
    return {
      type: 'doughnut',
      data: {
        labels: hasSplit ? ['Collected', 'Pending Due'] : ['No invoices yet'],
        datasets: [
          {
            data: hasSplit ? [paid, due] : [1],
            backgroundColor: hasSplit
              ? [isDark ? '#34d399' : '#047857', isDark ? '#f87171' : '#dc2626']
              : [isDark ? '#1b2e24' : '#e2ece0'],
            hoverOffset: hasSplit ? 6 : 0,
            borderWidth: 0,
            borderRadius: hasSplit ? 6 : 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '74%',
        animation: { animateRotate: true, animateScale: true, duration: 850, easing: 'easeOutQuart' },
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: hasSplit,
            backgroundColor: isDark ? 'rgba(11,24,18,0.96)' : 'rgba(6,46,36,0.95)',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => ` ${ctx.label}: ${formatRupees(Number(ctx.raw || 0))}`,
            },
          },
        },
      },
    };
  }, [data, isDark]);

  if (loading) return <LoadingState label="Computing analytics..." />;
  if (!data) return null;

  const invoiceCount = data.invoiceCount ?? 0;
  const purchaseCount = data.purchaseCount ?? 0;
  const collectionRate =
    data.collectionRate ?? (data.totalSales > 0 ? (data.paidTotal / data.totalSales) * 100 : 0);
  const avgInvoice =
    data.avgInvoiceValue ?? (invoiceCount > 0 ? data.totalSales / invoiceCount : 0);
  const netCashflow = data.netCashflow ?? data.totalSales - data.totalPurchase;
  const hasSplit = data.paidTotal > 0 || data.dueTotal > 0;

  const kpis: [string, string | number][] = [
    ['Total Sales', formatRupees(data.totalSales)],
    ['Total Purchases', formatRupees(data.totalPurchase)],
    ['Collected', formatRupees(data.paidTotal)],
    ['Customer Due', formatRupees(data.dueTotal)],
  ];
  const tables = [
    {
      title: 'Monthly Summary',
      head: ['Month', 'Sales', 'Purchases'],
      rows: (data.monthly12?.length ? data.monthly12 : data.monthly).map((m) => [
        m.month,
        formatRupees(m.sales),
        formatRupees(m.purchase),
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Analytics"
        subtitle="Sales, purchases, cashflow, and collection insights"
        actions={
          <ReportActions
            onPrint={() => printReport(settings, 'Analytics Report', kpis, tables, ['ch1', 'ch2', 'ch3'])}
            onPdf={() => downloadPdfReport(settings, 'Analytics Report', kpis, tables, ['ch1', 'ch2', 'ch3'])}
          />
        }
      />

      {/* Top 4 KPI Cards (matching Dashboard) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="Total Sales"
          value={formatRupees(data.totalSales)}
          sub={invoiceCount > 0 ? `${invoiceCount} invoices · avg ${formatCompactRupee(avgInvoice)}` : 'No invoices yet'}
          icon={IndianRupee}
          darkValueClass="dark:text-emerald-400"
          darkIconClass="dark:bg-emerald-500/15 dark:text-emerald-400"
        />
        <KpiCard
          label="Total Purchases"
          value={formatRupees(data.totalPurchase)}
          sub={purchaseCount > 0 ? `${purchaseCount} supplier bills` : 'No purchase bills yet'}
          icon={ShoppingBag}
          darkValueClass="dark:text-amber-400"
          darkIconClass="dark:bg-amber-500/15 dark:text-amber-400"
        />
        <KpiCard
          label="Collected"
          value={formatRupees(data.paidTotal)}
          sub={`${collectionRate.toFixed(1)}% collection rate`}
          icon={Wallet}
          darkValueClass="dark:text-sky-400"
          darkIconClass="dark:bg-sky-500/15 dark:text-sky-400"
        />
        <KpiCard
          label="Pending Due"
          value={formatRupees(data.dueTotal)}
          sub={data.dueTotal > 0 ? 'Outstanding receivable' : 'All settled'}
          icon={ClockAlert}
          darkValueClass="dark:text-red-400"
          darkIconClass="dark:bg-red-500/15 dark:text-red-400"
        />
      </div>

      {/* Informative Insights Strip */}
      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-4">
        <div className="flex flex-col gap-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-neutral-400 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            Net Cashflow (Sales − Purchase)
          </div>
          <div
            className={`font-mono tabular-nums text-lg font-bold ${
              netCashflow >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {netCashflow >= 0 ? '+' : ''}
            {formatRupees(netCashflow)}
          </div>
        </div>

        <div className="flex flex-col gap-1.5 sm:border-l sm:border-emerald-950/8 dark:sm:border-neutral-800 sm:pl-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-neutral-400">
            <span>Collection Progress</span>
            <span className="font-mono tabular-nums text-slate-800 dark:text-neutral-200">
              {collectionRate.toFixed(1)}%
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#e6efe3] dark:bg-neutral-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#043d2e] to-[#238767] dark:from-emerald-600 dark:to-emerald-400 transition-all duration-700 ease-out"
              style={{ width: `${Math.min(100, Math.max(0, collectionRate))}%` }}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 sm:border-l sm:border-emerald-950/8 dark:sm:border-neutral-800 sm:pl-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-neutral-400">
            Peak Performance
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-neutral-100 font-mono tabular-nums">
            {data.bestMonth ? (
              <>
                {formatCompactRupee(data.bestMonth.sales)}{' '}
                <span className="font-sans text-xs font-normal text-slate-500 dark:text-neutral-400">
                  in {data.bestMonth.label}
                </span>
              </>
            ) : (
              <span className="font-sans text-xs font-normal text-slate-400 dark:text-neutral-500">
                No peak recorded yet
              </span>
            )}
          </div>
          {data.bestDay && (
            <div className="text-[11px] text-slate-500 dark:text-neutral-400">
              Best day: {data.bestDay.label} ({formatCompactRupee(data.bestDay.sales)})
            </div>
          )}
        </div>
      </Card>

      {/* Primary Animated Comparison Chart */}
      <Card className="flex flex-col gap-4 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100">
              Sales vs Purchases
            </h2>
            <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
              {series.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Inline Legend */}
            <div className="hidden md:flex items-center gap-3 mr-2 text-xs text-slate-600 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                Sales
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-600 dark:bg-amber-400" />
                Purchases
              </span>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-[#eff5ec] dark:bg-neutral-900 border border-emerald-950/6 dark:border-neutral-800">
              {(
                [
                  { v: '30d', label: activeSeasonObj ? 'Season Days' : '30 Days' },
                  { v: '12m', label: '12 Months' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setRange(opt.v)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                    range === opt.v
                      ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-sm'
                      : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-[#eff5ec] dark:bg-neutral-900 border border-emerald-950/6 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setChartStyle('area')}
                title="Area chart"
                aria-label="Area chart"
                className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                  chartStyle === 'area'
                    ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-500 dark:text-neutral-400'
                }`}
              >
                <Activity className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
              <button
                type="button"
                onClick={() => setChartStyle('bar')}
                title="Bar chart"
                aria-label="Bar chart"
                className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                  chartStyle === 'bar'
                    ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-500 dark:text-neutral-400'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </div>

        {/* Inline summary metrics strip matching Dashboard Sales trend */}
        <div
          key={`cmp-stats-${range}-${selectedSeason}`}
          className="kb-chart-enter grid grid-cols-2 sm:grid-cols-4 gap-3 px-3.5 py-2.5 rounded-xl bg-[#f4f8f2] dark:bg-neutral-900/70 border border-emerald-950/5 dark:border-neutral-800/80"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
              Period Sales
            </div>
            <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-emerald-800 dark:text-emerald-400 truncate mt-0.5">
              {formatRupees(series.salesTotal)}
            </div>
          </div>
          <div className="min-w-0 border-l border-emerald-950/8 dark:border-neutral-800 pl-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
              Period Purchases
            </div>
            <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-amber-700 dark:text-amber-400 truncate mt-0.5">
              {formatRupees(series.purchaseTotal)}
            </div>
          </div>
          <div className="min-w-0 sm:border-l sm:border-emerald-950/8 dark:sm:border-neutral-800 sm:pl-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
              Net Difference
            </div>
            <div
              className={`font-mono tabular-nums text-sm sm:text-base font-bold truncate mt-0.5 ${
                series.netTotal >= 0
                  ? 'text-slate-900 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {series.netTotal >= 0 ? '+' : ''}
              {formatRupees(series.netTotal)}
            </div>
          </div>
          <div className="min-w-0 border-l border-emerald-950/8 dark:border-neutral-800 pl-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
              Peak Sales
            </div>
            <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-slate-900 dark:text-neutral-100 truncate mt-0.5">
              {series.peakValue > 0 ? (
                <span>
                  {formatCompactRupee(series.peakValue)}{' '}
                  <span className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                    · {series.peakLabel}
                  </span>
                </span>
              ) : (
                <span className="text-slate-400 dark:text-neutral-500">—</span>
              )}
            </div>
          </div>
        </div>

        <div className="relative h-72">
          <div key={`cmp-${range}-${chartStyle}-${theme}-${selectedSeason}`} className="kb-chart-enter h-full w-full">
            <ChartCanvas
              id="ch1"
              config={comparisonConfig as ChartConfiguration}
              className="h-full"
            />
          </div>
          {!series.hasActivity && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/85 dark:bg-[#132019]/90 border border-emerald-950/8 dark:border-emerald-900/50 text-xs font-medium text-slate-500 dark:text-neutral-400 backdrop-blur-sm shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                No sales or purchase activity in this period yet
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Secondary 2-Column Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        <Card className="lg:col-span-2 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100">
                Monthly Growth
              </h2>
              <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                Last 12 months sales vs purchases
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                Sales
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-600 dark:bg-amber-400" />
                Purchases
              </span>
            </div>
          </div>
          <div className="relative h-72 flex-1">
            <div key={`monthly-${theme}`} className="kb-chart-enter h-full w-full">
              <ChartCanvas id="ch2" config={monthlyConfig} className="h-full" />
            </div>
            {!monthlySeries.hasActivity && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/85 dark:bg-[#132019]/90 border border-emerald-950/8 dark:border-emerald-900/50 text-xs font-medium text-slate-500 dark:text-neutral-400 backdrop-blur-sm shadow-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                  Monthly bars appear as soon as you bill or purchase
                </div>
              </div>
            )}
          </div>
        </Card>

        <Card className="flex flex-col justify-between gap-4">
          <div>
            <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100">
              Collection Breakdown
            </h2>
            <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
              Paid vs pending invoice balance
            </p>
          </div>

          <div className="relative h-52 mx-auto w-full max-w-[220px]">
            {paidDueConfig && (
              <div key={`donut-${theme}`} className="kb-chart-enter h-full w-full">
                <ChartCanvas id="ch3" config={paidDueConfig} className="h-full" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-neutral-100">
                {hasSplit ? `${collectionRate.toFixed(0)}%` : '—'}
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
                {hasSplit ? 'Collected' : 'No bills'}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-3 border-t border-emerald-950/8 dark:border-neutral-800 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                Collected
              </span>
              <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                {formatRupees(data.paidTotal)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 dark:bg-red-400" />
                Pending Due
              </span>
              <span className="font-mono tabular-nums font-semibold text-red-600 dark:text-red-400">
                {formatRupees(data.dueTotal)}
              </span>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
