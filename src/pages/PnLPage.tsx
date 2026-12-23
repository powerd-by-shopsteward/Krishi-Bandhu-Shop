import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, todayStr } from '../shared/formatters.ts';
import type { PnLSummary } from '../shared/types.ts';
import {
  Button,
  Card,
  EmptyState,
  Input,
  KpiCard,
  Label,
  LoadingState,
  PageHeader,
  ReportActions,
} from '../components/ui/Primitives.tsx';

export function PnLPage() {
  const { settings, toast } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const today = todayStr();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<PnLSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<PnLSummary>(
        `/api/pnl?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&season=${encodeURIComponent(selectedSeason)}`
      );
      setData(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading Profit & Loss', 'error');
    } finally {
      setLoading(false);
    }
  }, [from, to, selectedSeason, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  function setToday() {
    const t = todayStr();
    setFrom(t);
    setTo(t);
  }
  function setThisMonth() {
    const t = todayStr();
    setFrom(`${t.slice(0, 7)}-01`);
    setTo(t);
  }
  function setThisYear() {
    const t = todayStr();
    setFrom(`${t.slice(0, 4)}-01-01`);
    setTo(t);
  }

  const kpis: [string, string | number][] = data
    ? [
        ['Revenue', formatRupees(data.totalRevenue)],
        ['COGS', formatRupees(data.totalCost)],
        ['Gross Profit', formatRupees(data.profit)],
        ['Margin %', `${data.margin.toFixed(1)}%`],
      ]
    : [];
  const tables = data
    ? [
        {
          head: ['Product', 'Qty', 'Revenue', 'Cost', 'Profit', 'Margin %'],
          rows: data.rows.map((r) => [
            r.name,
            `${r.qty} ${r.unit}`,
            formatRupees(r.revenue),
            formatRupees(r.cost),
            formatRupees(r.profit),
            `${r.margin.toFixed(1)}%`,
          ]),
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Profit & Loss"
        subtitle={`${fmtDate(from)} to ${fmtDate(to)}`}
        actions={
          <ReportActions
            onPrint={() => printReport(settings, 'Profit & Loss Report', kpis, tables)}
            onPdf={() => downloadPdfReport(settings, 'Profit & Loss Report', kpis, tables)}
          />
        }
      />

      <Card className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1">
          <Label>From</Label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="flex-1">
          <Label>To</Label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <Button size="sm" variant="ghost" onClick={setToday}>Today</Button>
          <Button size="sm" variant="ghost" onClick={setThisMonth}>This Month</Button>
          <Button size="sm" variant="ghost" onClick={setThisYear}>This Year</Button>
        </div>
      </Card>

      {loading ? (
        <LoadingState label="Calculating profit & loss..." />
      ) : !data ? null : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label="Revenue"
              value={formatRupees(data.totalRevenue)}
              darkValueClass="dark:text-sky-400"
            />
            <KpiCard
              label="COGS"
              value={formatRupees(data.totalCost)}
              darkValueClass="dark:text-amber-400"
            />
            <KpiCard
              label="Gross Profit"
              value={formatRupees(data.profit)}
              darkValueClass={data.profit >= 0 ? 'dark:text-emerald-400' : 'dark:text-red-400'}
            />
            <KpiCard
              label="Margin"
              value={`${data.margin.toFixed(1)}%`}
              darkValueClass={data.margin >= 0 ? 'dark:text-emerald-400' : 'dark:text-red-400'}
            />
          </div>

          <Card className="p-0 overflow-hidden">
            {data.rows.length === 0 ? (
              <EmptyState title="No sales in selected date range" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="text-left px-4 py-3 font-medium">Product</th>
                      <th className="text-right px-4 py-3 font-medium">Sold Qty</th>
                      <th className="text-right px-4 py-3 font-medium">Revenue</th>
                      <th className="text-right px-4 py-3 font-medium">Cost</th>
                      <th className="text-right px-4 py-3 font-medium">Profit</th>
                      <th className="text-right px-4 py-3 font-medium">Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {data.rows.map((r) => (
                      <tr key={r.key}>
                        <td className="px-4 py-3 font-medium">{r.name}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                          {r.qty} {r.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupees(r.revenue)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {formatRupees(r.cost)}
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
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
