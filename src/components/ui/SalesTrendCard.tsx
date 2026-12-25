import { useEffect, useMemo, useState } from 'react';
import type { Chart, ChartConfiguration, Plugin, ScriptableContext } from 'chart.js';
import { Activity, BarChart3 } from 'lucide-react';
import { formatRupees } from '../../shared/formatters.ts';
import type {
  DashboardSummary,
  SalesTrendRange,
  SalesTrendSeries,
  SeasonTrendRange,
  ThemeMode,
} from '../../shared/types.ts';
import { ChartCanvas } from './ChartCanvas.tsx';
import { Card } from './Primitives.tsx';

type ChartStyle = 'area' | 'bar';

const ALL_TIME_RANGE_OPTIONS: { value: SalesTrendRange; label: string; short: string }[] = [
  { value: '8w', label: '8 Weeks', short: '8W' },
  { value: '12m', label: '12 Months', short: '12M' },
  { value: '3y', label: '3 Years', short: '3Y' },
  { value: 'yearly', label: 'Yearly', short: 'Yr' },
];

const SEASON_RANGE_OPTIONS: { value: SeasonTrendRange; label: string; short: string }[] = [
  { value: 'days', label: 'Days', short: 'Days' },
  { value: 'weeks', label: 'Weeks', short: 'Weeks' },
];

function formatCompactRupee(value: number): string {
  const n = Number(value || 0);
  if (n >= 10_000_000) return `₹${(n / 10_000_000).toFixed(n % 10_000_000 === 0 ? 0 : 1)}Cr`;
  if (n >= 100_000) return `₹${(n / 100_000).toFixed(n % 100_000 === 0 ? 0 : 1)}L`;
  if (n >= 1_000) return `₹${(n / 1_000).toFixed(n >= 10_000 || n % 1_000 === 0 ? 0 : 1)}k`;
  return `₹${n.toLocaleString('en-IN')}`;
}

function buildFallbackSeries(data: DashboardSummary): SalesTrendSeries {
  const labels = data.monthlyLabels || [];
  const values = data.monthlyValues || [];
  const total = values.reduce((s, v) => s + Number(v || 0), 0);
  const average = values.length > 0 ? total / values.length : 0;
  let peakValue = 0;
  let peakLabel = '';
  values.forEach((v, idx) => {
    if (v > peakValue) {
      peakValue = v;
      peakLabel = labels[idx] || '';
    }
  });
  return {
    range: '12m',
    subtitle: 'Monthly revenue overview · last 12 months',
    avgLabel: 'Avg / month',
    labels,
    values,
    counts: values.map(() => 0),
    total,
    average,
    peakLabel,
    peakValue,
    points: labels.map((label, idx) => ({
      key: label,
      label,
      subLabel: label,
      value: values[idx] || 0,
      count: 0,
    })),
  };
}

function createCrosshairPlugin(isDark: boolean): Plugin {
  return {
    id: 'kbCrosshair',
    afterDatasetsDraw(chart: Chart) {
      const active = chart.tooltip?.getActiveElements?.() || [];
      if (!active.length) return;
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      const el = active[0].element;
      const x = el.x;
      const y = el.y;

      ctx.save();
      // Vertical dashed guide line
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = isDark ? 'rgba(52, 211, 153, 0.45)' : 'rgba(6, 95, 70, 0.28)';
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      // Soft outer halo on line chart
      if ((chart.config as ChartConfiguration).type === 'line') {
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? 'rgba(52, 211, 153, 0.18)' : 'rgba(4, 120, 87, 0.14)';
        ctx.fill();
      }
      ctx.restore();
    },
  };
}

function createLineGlowPlugin(isDark: boolean): Plugin {
  return {
    id: 'kbLineGlow',
    beforeDatasetDraw(chart: Chart) {
      if ((chart.config as ChartConfiguration).type !== 'line') return;
      const { ctx } = chart;
      ctx.save();
      ctx.shadowColor = isDark ? 'rgba(52, 211, 153, 0.42)' : 'rgba(4, 120, 87, 0.24)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 5;
    },
    afterDatasetDraw(chart: Chart) {
      if ((chart.config as ChartConfiguration).type !== 'line') return;
      chart.ctx.restore();
    },
  };
}

export function SalesTrendCard({
  data,
  theme,
}: {
  data: DashboardSummary;
  theme: ThemeMode;
}) {
  const seasonTrends = data.seasonTrends || null;
  const isSeasonMode = Boolean(seasonTrends);
  const [range, setRange] = useState<SalesTrendRange>('12m');
  const [seasonRange, setSeasonRange] = useState<SeasonTrendRange>(
    () => seasonTrends?.defaultView || 'days'
  );
  const [style, setStyle] = useState<ChartStyle>('area');

  useEffect(() => {
    if (seasonTrends) {
      setSeasonRange(seasonTrends.defaultView);
    }
  }, [seasonTrends?.seasonId, seasonTrends?.defaultView]);

  const activeRangeKey = isSeasonMode ? `s-${seasonTrends!.seasonId}-${seasonRange}` : `a-${range}`;

  const series = useMemo<SalesTrendSeries>(() => {
    if (seasonTrends) {
      return seasonRange === 'weeks' ? seasonTrends.weeks : seasonTrends.days;
    }
    if (data.trends && data.trends[range]) return data.trends[range];
    return buildFallbackSeries(data);
  }, [data, range, seasonTrends, seasonRange]);

  const isDark = theme === 'dark';
  const hasSales = series.total > 0;
  const isSparse = series.points.length <= 2;
  const isSinglePoint = series.points.length === 1;

  const chartConfig = useMemo<ChartConfiguration<'line' | 'bar'>>(() => {
    const maxVal = Math.max(0, ...series.values);
    const stroke = isDark ? '#34d399' : '#047857';
    const crosshairPlugin = createCrosshairPlugin(isDark);
    const glowPlugin = createLineGlowPlugin(isDark);

    const commonScales = {
      y: {
        beginAtZero: true,
        suggestedMax: maxVal === 0 ? 1000 : maxVal * 1.15,
        border: { display: false },
        ticks: {
          color: isDark ? '#8a8a8a' : '#64748b',
          font: { size: 11, family: '"Plus Jakarta Sans", system-ui, sans-serif' },
          maxTicksLimit: 5,
          padding: 8,
          callback: (v: string | number) => formatCompactRupee(Number(v)),
        },
        grid: {
          color: isDark ? 'rgba(52,211,153,0.08)' : 'rgba(6,78,59,0.07)',
          tickLength: 0,
        },
      },
      x: {
        offset: isSparse,
        border: { display: false },
        ticks: {
          color: isDark ? '#8ba396' : '#64748b',
          font: { size: 11, family: '"Plus Jakarta Sans", system-ui, sans-serif' },
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: isSeasonMode ? 10 : range === '8w' ? 8 : 12,
          padding: 6,
        },
        grid: { display: false },
      },
    };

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
      displayColors: false,
      titleFont: { size: 11, weight: 'normal' as const },
      bodyFont: { size: 14, weight: 'bold' as const },
      footerFont: { size: 11, weight: 'normal' as const },
      callbacks: {
        title: (items: { dataIndex: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0;
          return series.points[idx]?.subLabel || series.labels[idx] || '';
        },
        label: (ctx: { parsed: { y: number | null } }) => formatRupees(ctx.parsed.y || 0),
        footer: (items: { dataIndex: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0;
          const cnt = series.counts[idx] ?? 0;
          if (!data.trends) return '';
          return cnt === 1 ? '1 invoice' : `${cnt} invoices`;
        },
      },
    };

    if (style === 'bar') {
      return {
        type: 'bar',
        data: {
          labels: series.labels,
          datasets: [
            {
              label: 'Sales',
              data: series.values,
              backgroundColor: (ctx: ScriptableContext<'bar'>) => {
                const { chart } = ctx;
                const { ctx: c, chartArea } = chart;
                if (!chartArea) return isDark ? '#10b981' : '#047857';
                const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                if (isDark) {
                  g.addColorStop(0, '#34d399');
                  g.addColorStop(1, 'rgba(16, 185, 129, 0.22)');
                } else {
                  g.addColorStop(0, '#047857');
                  g.addColorStop(1, 'rgba(4, 120, 87, 0.24)');
                }
                return g;
              },
              hoverBackgroundColor: isDark ? '#6ee7b7' : '#065f46',
              borderRadius: { topLeft: 8, topRight: 8, bottomLeft: 2, bottomRight: 2 },
              borderSkipped: false,
              maxBarThickness: isSinglePoint ? 64 : 38,
              minBarLength: hasSales ? 0 : 3,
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
            delay: (ctx) => (ctx.type === 'data' && ctx.mode === 'default' ? ctx.dataIndex * 38 : 0),
          },
          plugins: { legend: { display: false }, tooltip },
          scales: commonScales,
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
            data: series.values,
            borderColor: stroke,
            backgroundColor: (ctx: ScriptableContext<'line'>) => {
              const { chart } = ctx;
              const { ctx: c, chartArea } = chart;
              if (!chartArea) return isDark ? 'rgba(52,211,153,0.12)' : 'rgba(4,120,87,0.1)';
              const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              if (isDark) {
                g.addColorStop(0, 'rgba(52, 211, 153, 0.30)');
                g.addColorStop(0.55, 'rgba(52, 211, 153, 0.08)');
                g.addColorStop(1, 'rgba(52, 211, 153, 0)');
              } else {
                g.addColorStop(0, 'rgba(4, 120, 87, 0.22)');
                g.addColorStop(0.6, 'rgba(4, 120, 87, 0.06)');
                g.addColorStop(1, 'rgba(4, 120, 87, 0)');
              }
              return g;
            },
            tension: 0.42,
            fill: true,
            borderWidth: 2.75,
            pointRadius: isSinglePoint ? 6 : hasSales ? 3.25 : 2.5,
            pointHoverRadius: isSinglePoint ? 8 : 6,
            pointBackgroundColor: isDark ? '#0f1813' : '#ffffff',
            pointHoverBackgroundColor: stroke,
            pointBorderColor: stroke,
            pointBorderWidth: 2,
            pointHoverBorderColor: isDark ? '#0f1813' : '#ffffff',
            pointHoverBorderWidth: 2.5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        animation: {
          duration: 820,
          easing: 'easeOutQuart',
        },
        animations: {
          y: {
            easing: 'easeOutQuart',
            duration: 820,
            from: (ctx) => {
              if (ctx.type === 'data' && ctx.mode === 'default') {
                const scale = ctx.chart.scales?.y;
                return scale ? scale.bottom : 240;
              }
              return undefined;
            },
          },
        },
        transitions: {
          active: {
            animation: { duration: 180 },
          },
        },
        plugins: { legend: { display: false }, tooltip },
        scales: commonScales,
      },
      plugins: [crosshairPlugin, glowPlugin],
    };
  }, [series, style, isDark, range, isSeasonMode, isSparse, isSinglePoint, hasSales, data.trends]);

  return (
    <Card className="lg:col-span-2 flex flex-col gap-4 overflow-hidden">
      {/* Header + Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-neutral-100">
            Sales trend
          </h2>
          <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
            {series.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {/* Range segmented control */}
          <div
            role="tablist"
            aria-label="Sales trend timeframe"
            className="inline-flex items-center p-1 rounded-xl bg-[#eff5ec] dark:bg-neutral-900 border border-emerald-950/6 dark:border-neutral-800"
          >
            {isSeasonMode
              ? SEASON_RANGE_OPTIONS.map((opt) => {
                  const active = seasonRange === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSeasonRange(opt.value)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-[0_1px_3px_rgba(6,78,59,0.12)] dark:shadow-none'
                          : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
                      }`}
                    >
                      <span className="hidden sm:inline">{opt.label}</span>
                      <span className="sm:hidden">{opt.short}</span>
                    </button>
                  );
                })
              : ALL_TIME_RANGE_OPTIONS.map((opt) => {
                  const active = range === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setRange(opt.value)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-[0_1px_3px_rgba(6,78,59,0.12)] dark:shadow-none'
                          : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
                      }`}
                    >
                      <span className="hidden sm:inline">{opt.label}</span>
                      <span className="sm:hidden">{opt.short}</span>
                    </button>
                  );
                })}
          </div>

          {/* Chart style toggle */}
          <div className="inline-flex items-center p-1 rounded-xl bg-[#eff5ec] dark:bg-neutral-900 border border-emerald-950/6 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setStyle('area')}
              title="Area chart"
              aria-label="Area chart"
              className={`p-1.5 rounded-lg transition-all duration-200 cursor-pointer ${
                style === 'area'
                  ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-[0_1px_3px_rgba(6,78,59,0.12)] dark:shadow-none'
                  : 'text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
              }`}
            >
              <Activity className="w-3.5 h-3.5" strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => setStyle('bar')}
              title="Bar chart"
              aria-label="Bar chart"
              className={`p-1.5 rounded-lg transition-all duration-200 cursor-pointer ${
                style === 'bar'
                  ? 'bg-white dark:bg-neutral-800 text-emerald-900 dark:text-emerald-400 shadow-[0_1px_3px_rgba(6,78,59,0.12)] dark:shadow-none'
                  : 'text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>

      {/* Inline summary metrics */}
      <div
        key={`stats-${activeRangeKey}`}
        className="kb-chart-enter grid grid-cols-3 gap-3 px-3.5 py-2.5 rounded-xl bg-[#f4f8f2] dark:bg-neutral-900/70 border border-emerald-950/5 dark:border-neutral-800/80"
      >
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
            Period total
          </div>
          <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-slate-900 dark:text-emerald-400 truncate mt-0.5">
            {formatRupees(series.total)}
          </div>
        </div>
        <div className="min-w-0 border-l border-emerald-950/8 dark:border-neutral-800 pl-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
            {series.avgLabel}
          </div>
          <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-slate-900 dark:text-neutral-100 truncate mt-0.5">
            {formatRupees(series.average)}
          </div>
        </div>
        <div className="min-w-0 border-l border-emerald-950/8 dark:border-neutral-800 pl-3">
          <div className="text-[11px] font-medium text-slate-500 dark:text-neutral-400">
            Peak period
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

      {/* Animated Chart Area */}
      <div className="relative h-60 flex-1 min-h-[220px]">
        <div key={`${activeRangeKey}-${style}-${theme}`} className="kb-chart-enter h-full w-full">
          <ChartCanvas
            id="dash-chart"
            config={chartConfig as ChartConfiguration}
            className="h-full"
          />
        </div>
        {!hasSales && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/85 dark:bg-[#132019]/90 border border-emerald-950/8 dark:border-emerald-900/50 text-xs font-medium text-slate-500 dark:text-neutral-400 backdrop-blur-sm shadow-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              No sales recorded in this period yet
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
