import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Lightbulb, Printer } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, todayStr, txDate } from '../shared/formatters.ts';
import type { Expense, RangeReportResponse, ReturnRecord } from '../shared/types.ts';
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
  useVisibleCount,
} from '../components/ui/Primitives.tsx';

type ReportTab = 'sales' | 'payments' | 'purchases' | 'returns' | 'expenses';
type PresetKey = 'today' | '7d' | 'month' | 'last-month' | 'year' | 'all' | 'custom';

interface ReturnRow extends ReturnRecord {
  invoiceNo: string;
  customerName: string;
}

interface ExpensesResponse {
  from: string;
  to: string;
  total: number;
  expenses: Expense[];
}

function shiftDate(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function lastMonthBounds(today: string): { from: string; to: string } {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00`);
  d.setDate(0); // last day of previous month
  const to = d.toISOString().slice(0, 10);
  const from = `${to.slice(0, 7)}-01`;
  return { from, to };
}

function csvCell(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsvFile(fileName: string, head: string[], rows: (string | number)[][]): void {
  const lines = [head.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReportsPage() {
  const { settings, toast } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const today = todayStr();
  const [preset, setPreset] = useState<PresetKey>('month');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [activeTab, setActiveTab] = useState<ReportTab>('sales');
  const [search, setSearch] = useState('');

  const sQuery = encodeURIComponent(selectedSeason);
  const reportUrl = `/api/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&season=${sQuery}`;
  const expenseUrl = `/api/expenses?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&season=${sQuery}`;
  const returnsUrl = `/api/returns?season=${sQuery}`;

  const cachedReport = api.peek<RangeReportResponse>(reportUrl);
  const cachedExpenses = api.peek<ExpensesResponse>(expenseUrl);
  const cachedReturns = api.peek<{ returns: ReturnRow[] }>(returnsUrl);

  const [data, setData] = useState<RangeReportResponse | null>(() => cachedReport || null);
  const [expensesData, setExpensesData] = useState<ExpensesResponse | null>(() => cachedExpenses || null);
  const [allReturns, setAllReturns] = useState<ReturnRow[]>(() => cachedReturns?.returns || []);
  const [loading, setLoading] = useState(() => !cachedReport);

  const { visibleCount, loadMore } = useVisibleCount(`${activeTab}|${from}|${to}|${search}|${selectedSeason}`);

  const load = useCallback(async () => {
    if (!api.peek<RangeReportResponse>(reportUrl)) setLoading(true);
    try {
      const [rep, exp, ret] = await Promise.all([
        api.get<RangeReportResponse>(reportUrl),
        api.get<ExpensesResponse>(expenseUrl).catch(() => null),
        api.get<{ returns: ReturnRow[] }>(returnsUrl).catch(() => null),
      ]);
      setData(rep);
      if (exp) setExpensesData(exp);
      if (ret?.returns) setAllReturns(ret.returns);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading reports', 'error');
    } finally {
      setLoading(false);
    }
  }, [reportUrl, expenseUrl, returnsUrl, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  function applyPreset(next: PresetKey) {
    setPreset(next);
    const t = todayStr();
    if (next === 'today') {
      setFrom(t);
      setTo(t);
    } else if (next === '7d') {
      setFrom(shiftDate(t, -6));
      setTo(t);
    } else if (next === 'month') {
      setFrom(`${t.slice(0, 7)}-01`);
      setTo(t);
    } else if (next === 'last-month') {
      const lm = lastMonthBounds(t);
      setFrom(lm.from);
      setTo(lm.to);
    } else if (next === 'year') {
      setFrom(`${t.slice(0, 4)}-01-01`);
      setTo(t);
    } else if (next === 'all') {
      setFrom('2020-01-01');
      setTo(t);
    }
  }

  const rangeReturns = useMemo(
    () =>
      allReturns
        .filter((r) => {
          const d = txDate(r as unknown as Record<string, unknown>, 'return_date');
          return d >= from && d <= to;
        })
        .sort((a, b) => b.return_date.localeCompare(a.return_date)),
    [allReturns, from, to]
  );

  const rangeExpenses = useMemo(
    () => (expensesData?.expenses || []).slice().sort((a, b) => b.expense_date.localeCompare(a.expense_date)),
    [expensesData]
  );

  const returnsTotal = useMemo(
    () => rangeReturns.reduce((s, r) => s + Number(r.amount || 0), 0),
    [rangeReturns]
  );
  const expensesTotal = useMemo(
    () => rangeExpenses.reduce((s, e) => s + Number(e.amount || 0), 0),
    [rangeExpenses]
  );

  const metrics = useMemo(() => {
    if (!data) return null;
    const regularInvoices = data.invoices.filter(
      (i) => !i.invoice_no.startsWith('RET-') && !i.invoice_no.startsWith('OLD-')
    );
    const unpaidInvoices = data.invoices.filter((i) => Number(i.due) > 0);
    const unpaidInvoiceTotal = unpaidInvoices.reduce((s, i) => s + Number(i.due || 0), 0);
    const creditEntriesTotal = data.invoices
      .filter((i) => Number(i.due) < 0)
      .reduce((s, i) => s + Math.abs(Number(i.due || 0)), 0);
    const invoiceSpotPaid = data.invoices.reduce((s, i) => s + Number(i.paid || 0), 0);
    const purchasePaid = data.purchases.reduce((s, b) => s + Number(b.paid || 0), 0);
    const purchaseBalance = data.purchases.reduce((s, b) => s + Number(b.balance || 0), 0);
    const unpaidPurchasesCount = data.purchases.filter((b) => Number(b.balance) > 0).length;

    const cashInflow = invoiceSpotPaid + data.paymentsOnlyTotal;
    const cashOutflow = purchasePaid + expensesTotal;
    const netCash = cashInflow - cashOutflow;

    const modeTotals = new Map<string, number>();
    for (const p of data.payments) {
      const key = (p.mode || 'cash').toUpperCase();
      modeTotals.set(key, (modeTotals.get(key) || 0) + Number(p.amount || 0));
    }

    return {
      regularCount: regularInvoices.length,
      unpaidCount: unpaidInvoices.length,
      unpaidInvoiceTotal,
      creditEntriesTotal,
      invoiceSpotPaid,
      purchasePaid,
      purchaseBalance,
      unpaidPurchasesCount,
      cashInflow,
      cashOutflow,
      netCash,
      modeTotals: [...modeTotals.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [data, expensesTotal]);

  const suggestions = useMemo(() => {
    if (!data || !metrics) return [];
    const list: { text: string; actionLabel?: string; onClick?: () => void }[] = [];

    if (data.invoices.length === 0 && data.purchases.length === 0 && data.payments.length === 0) {
      list.push({
        text: 'No sales, payments, or purchases were found in this date range.',
        actionLabel: 'Try Last Month',
        onClick: () => applyPreset('last-month'),
      });
      return list;
    }

    if (data.totalDue < 0) {
      list.push({
        text: `Due from range is negative (${formatRupees(data.totalDue)}) because return credits or excess payments (${formatRupees(metrics.creditEntriesTotal)}) exceed unpaid bills (${formatRupees(metrics.unpaidInvoiceTotal)}) in this period.`,
        actionLabel: 'View Sales',
        onClick: () => setActiveTab('sales'),
      });
    } else if (metrics.unpaidCount > 0) {
      list.push({
        text: `${metrics.unpaidCount} invoice${metrics.unpaidCount === 1 ? '' : 's'} in this range still have ${formatRupees(metrics.unpaidInvoiceTotal)} pending due.`,
        actionLabel: 'Review Sales',
        onClick: () => setActiveTab('sales'),
      });
    }

    if (metrics.unpaidPurchasesCount > 0 && metrics.purchaseBalance > 0) {
      list.push({
        text: `${metrics.unpaidPurchasesCount} supplier purchase bill${metrics.unpaidPurchasesCount === 1 ? '' : 's'} have ${formatRupees(metrics.purchaseBalance)} balance left to pay.`,
        actionLabel: 'View Purchases',
        onClick: () => setActiveTab('purchases'),
      });
    }

    if (rangeReturns.length > 0 && data.totalSales > 0 && returnsTotal / data.totalSales >= 0.15) {
      list.push({
        text: `Returns (${formatRupees(returnsTotal)}) are high compared to sales (${formatRupees(data.totalSales)}) in this period.`,
        actionLabel: 'Inspect Returns',
        onClick: () => setActiveTab('returns'),
      });
    }

    if (metrics.netCash < 0) {
      list.push({
        text: `Cash outflow (${formatRupees(metrics.cashOutflow)}) exceeded inflow (${formatRupees(metrics.cashInflow)}) by ${formatRupees(Math.abs(metrics.netCash))}.`,
        actionLabel: 'Check Expenses',
        onClick: () => setActiveTab('expenses'),
      });
    }

    return list;
  }, [data, metrics, rangeReturns.length, returnsTotal]);

  const q = search.trim().toLowerCase();

  const filteredInvoices = useMemo(
    () =>
      (data?.invoices || []).filter(
        (i) =>
          !q ||
          i.invoice_no.toLowerCase().includes(q) ||
          i.customerName.toLowerCase().includes(q)
      ),
    [data, q]
  );

  const filteredPayments = useMemo(
    () =>
      (data?.payments || []).filter(
        (p) =>
          !q ||
          p.customerName.toLowerCase().includes(q) ||
          (p.mode || '').toLowerCase().includes(q) ||
          (p.notes || '').toLowerCase().includes(q)
      ),
    [data, q]
  );

  const filteredPurchases = useMemo(
    () =>
      (data?.purchases || []).filter(
        (b) =>
          !q ||
          b.bill_no.toLowerCase().includes(q) ||
          b.supplierName.toLowerCase().includes(q)
      ),
    [data, q]
  );

  const filteredReturns = useMemo(
    () =>
      rangeReturns.filter(
        (r) =>
          !q ||
          r.product_name.toLowerCase().includes(q) ||
          r.customerName.toLowerCase().includes(q) ||
          (r.invoiceNo || '').toLowerCase().includes(q) ||
          (r.reason || '').toLowerCase().includes(q)
      ),
    [rangeReturns, q]
  );

  const filteredExpenses = useMemo(
    () =>
      rangeExpenses.filter(
        (e) =>
          !q ||
          (e.category || '').toLowerCase().includes(q) ||
          (e.notes || '').toLowerCase().includes(q)
      ),
    [rangeExpenses, q]
  );

  const rangeLabel = `${fmtDate(from)} - ${fmtDate(to)}`;
  const fileStamp = `${from}_to_${to}`;

  function exportSalesPdf() {
    if (!data) return;
    downloadPdfReport(
      settings,
      `Sales Report (${rangeLabel})`,
      [
        ['Net Sales', formatRupees(data.totalSales)],
        ['Spot Paid', formatRupees(metrics?.invoiceSpotPaid || 0)],
        ['Net Bill Due', formatRupees(data.totalDue)],
      ],
      [
        {
          head: ['Invoice', 'Date', 'Customer', 'Total', 'Paid', 'Due'],
          rows: filteredInvoices.map((i) => [
            i.invoice_no,
            fmtDate(i.invoice_date),
            i.customerName,
            formatRupees(i.total),
            formatRupees(i.paid),
            formatRupees(i.due),
          ]),
        },
      ]
    );
  }

  function exportPaymentsPdf() {
    if (!data) return;
    downloadPdfReport(
      settings,
      `Payments Report (${rangeLabel})`,
      [['Payments Collected', formatRupees(data.paymentsOnlyTotal)]],
      [
        {
          head: ['Date', 'Customer', 'Mode', 'Amount', 'Notes'],
          rows: filteredPayments.map((p) => [
            fmtDate(p.payment_date),
            p.customerName,
            (p.mode || 'cash').toUpperCase(),
            formatRupees(p.amount),
            p.notes || '-',
          ]),
        },
      ]
    );
  }

  function exportPurchasesPdf() {
    if (!data) return;
    downloadPdfReport(
      settings,
      `Purchase Report (${rangeLabel})`,
      [
        ['Total Purchases', formatRupees(data.totalPurchases)],
        ['Paid', formatRupees(metrics?.purchasePaid || 0)],
        ['Balance', formatRupees(metrics?.purchaseBalance || 0)],
      ],
      [
        {
          head: ['Bill #', 'Date', 'Supplier', 'Total', 'Paid', 'Balance'],
          rows: filteredPurchases.map((b) => [
            b.bill_no,
            fmtDate(b.bill_date),
            b.supplierName,
            formatRupees(b.total),
            formatRupees(b.paid),
            formatRupees(b.balance),
          ]),
        },
      ]
    );
  }

  function exportReturnsPdf() {
    downloadPdfReport(
      settings,
      `Returns Report (${rangeLabel})`,
      [
        ['Returns Count', filteredReturns.length],
        ['Total Refunded', formatRupees(returnsTotal)],
      ],
      [
        {
          head: ['Date', 'Invoice', 'Customer', 'Product', 'Qty', 'Amount', 'Reason'],
          rows: filteredReturns.map((r) => [
            fmtDate(r.return_date),
            r.invoiceNo || '-',
            r.customerName,
            r.product_name,
            `${r.qty} ${r.unit}`,
            formatRupees(r.amount),
            r.reason || '-',
          ]),
        },
      ]
    );
  }

  function exportExpensesPdf() {
    downloadPdfReport(
      settings,
      `Expenses Report (${rangeLabel})`,
      [
        ['Entries', filteredExpenses.length],
        ['Total Expenses', formatRupees(expensesTotal)],
      ],
      [
        {
          head: ['Date', 'Category', 'Amount', 'Notes'],
          rows: filteredExpenses.map((e) => [
            fmtDate(e.expense_date),
            e.category || 'General',
            formatRupees(e.amount),
            e.notes || '-',
          ]),
        },
      ]
    );
  }

  function exportActiveCsv() {
    if (activeTab === 'sales') {
      downloadCsvFile(
        `sales-${fileStamp}.csv`,
        ['Invoice', 'Date', 'Customer', 'Total', 'Paid', 'Due'],
        filteredInvoices.map((i) => [
          i.invoice_no,
          i.invoice_date,
          i.customerName,
          Number(i.total).toFixed(2),
          Number(i.paid).toFixed(2),
          Number(i.due).toFixed(2),
        ])
      );
    } else if (activeTab === 'payments') {
      downloadCsvFile(
        `payments-${fileStamp}.csv`,
        ['Date', 'Customer', 'Mode', 'Amount', 'Notes'],
        filteredPayments.map((p) => [
          p.payment_date,
          p.customerName,
          p.mode || 'cash',
          Number(p.amount).toFixed(2),
          p.notes || '',
        ])
      );
    } else if (activeTab === 'purchases') {
      downloadCsvFile(
        `purchases-${fileStamp}.csv`,
        ['Bill #', 'Date', 'Supplier', 'Total', 'Paid', 'Balance'],
        filteredPurchases.map((b) => [
          b.bill_no,
          b.bill_date,
          b.supplierName,
          Number(b.total).toFixed(2),
          Number(b.paid).toFixed(2),
          Number(b.balance).toFixed(2),
        ])
      );
    } else if (activeTab === 'returns') {
      downloadCsvFile(
        `returns-${fileStamp}.csv`,
        ['Date', 'Invoice', 'Customer', 'Product', 'Qty', 'Unit', 'Amount', 'Reason'],
        filteredReturns.map((r) => [
          r.return_date,
          r.invoiceNo || '',
          r.customerName,
          r.product_name,
          r.qty,
          r.unit,
          Number(r.amount).toFixed(2),
          r.reason || '',
        ])
      );
    } else {
      downloadCsvFile(
        `expenses-${fileStamp}.csv`,
        ['Date', 'Category', 'Amount', 'Notes'],
        filteredExpenses.map((e) => [
          e.expense_date,
          e.category || 'General',
          Number(e.amount).toFixed(2),
          e.notes || '',
        ])
      );
    }
    toast('CSV exported', 'success');
  }

  function exportActivePdf() {
    if (activeTab === 'sales') exportSalesPdf();
    else if (activeTab === 'payments') exportPaymentsPdf();
    else if (activeTab === 'purchases') exportPurchasesPdf();
    else if (activeTab === 'returns') exportReturnsPdf();
    else exportExpensesPdf();
  }

  function buildCompleteTables() {
    if (!data) return [];
    const sections = [
      {
        title: 'Sales Invoices',
        head: ['Invoice', 'Date', 'Customer', 'Total', 'Paid', 'Due'],
        rows: data.invoices.map((i) => [
          i.invoice_no,
          fmtDate(i.invoice_date),
          i.customerName,
          formatRupees(i.total),
          formatRupees(i.paid),
          formatRupees(i.due),
        ]),
      },
      {
        title: 'Payments Collected',
        head: ['Date', 'Customer', 'Mode', 'Amount', 'Notes'],
        rows: data.payments.map((p) => [
          fmtDate(p.payment_date),
          p.customerName,
          (p.mode || 'cash').toUpperCase(),
          formatRupees(p.amount),
          p.notes || '-',
        ]),
      },
      {
        title: 'Supplier Purchases',
        head: ['Bill #', 'Date', 'Supplier', 'Total', 'Paid', 'Balance'],
        rows: data.purchases.map((b) => [
          b.bill_no,
          fmtDate(b.bill_date),
          b.supplierName,
          formatRupees(b.total),
          formatRupees(b.paid),
          formatRupees(b.balance),
        ]),
      },
    ];
    if (rangeReturns.length) {
      sections.push({
        title: 'Returns & Refunds',
        head: ['Date', 'Invoice', 'Customer', 'Product', 'Amount', 'Reason'],
        rows: rangeReturns.map((r) => [
          fmtDate(r.return_date),
          r.invoiceNo || '-',
          r.customerName,
          r.product_name,
          formatRupees(r.amount),
          r.reason || '-',
        ]),
      });
    }
    if (rangeExpenses.length) {
      sections.push({
        title: 'Expenses',
        head: ['Date', 'Category', 'Amount', 'Notes'],
        rows: rangeExpenses.map((e) => [
          fmtDate(e.expense_date),
          e.category || 'General',
          formatRupees(e.amount),
          e.notes || '-',
        ]),
      });
    }
    return sections;
  }

  function buildCompleteKpis(): [string, string | number][] {
    if (!data) return [];
    return [
      ['Net Sales', formatRupees(data.totalSales)],
      ['Payments Collected', formatRupees(data.paymentsOnlyTotal)],
      ['Purchases', formatRupees(data.totalPurchases)],
      ['Returns', formatRupees(returnsTotal)],
      ['Expenses', formatRupees(expensesTotal)],
    ];
  }

  function printAll() {
    if (!data) return;
    printReport(settings, `Complete Report (${rangeLabel})`, buildCompleteKpis(), buildCompleteTables());
  }

  function downloadAllPdf() {
    if (!data) return;
    downloadPdfReport(settings, `Complete Report (${rangeLabel})`, buildCompleteKpis(), buildCompleteTables());
  }

  const presetButtons: { id: PresetKey; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: '7 Days' },
    { id: 'month', label: 'Month' },
    { id: 'last-month', label: 'Last Month' },
    { id: 'year', label: 'Year' },
    { id: 'all', label: 'All Time' },
  ];

  const tabs: { id: ReportTab; label: string; count: number }[] = [
    { id: 'sales', label: 'Sales', count: data?.invoices.length || 0 },
    { id: 'payments', label: 'Payments', count: data?.payments.length || 0 },
    { id: 'purchases', label: 'Purchases', count: data?.purchases.length || 0 },
    { id: 'returns', label: 'Returns', count: rangeReturns.length },
    { id: 'expenses', label: 'Expenses', count: rangeExpenses.length },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Reports"
        subtitle="Preview, filter, export CSV/PDF, and print complete summaries for any date range"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={printAll} disabled={!data}>
              <Printer className="w-3.5 h-3.5" />
              Print All
            </Button>
            <Button variant="primary" size="sm" onClick={downloadAllPdf} disabled={!data}>
              <FileDown className="w-3.5 h-3.5" />
              Complete PDF
            </Button>
          </>
        }
      />

      {/* Date Range & Presets */}
      <Card className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {presetButtons.map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={preset === p.id ? 'primary' : 'ghost'}
              onClick={() => applyPreset(p.id)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label>From</Label>
            <Input
              type="date"
              value={from}
              onChange={(e) => {
                setPreset('custom');
                setFrom(e.target.value);
              }}
            />
          </div>
          <div>
            <Label>To</Label>
            <Input
              type="date"
              value={to}
              onChange={(e) => {
                setPreset('custom');
                setTo(e.target.value);
              }}
            />
          </div>
        </div>
      </Card>

      {loading && !data ? (
        <LoadingState label="Preparing reports..." />
      ) : !data || !metrics ? null : (
        <>
          {/* Smart Suggestions (real findings from selected range) */}
          {suggestions.length > 0 && (
            <Card className="py-3.5 px-4 flex flex-col gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                <span>Insights for {rangeLabel}</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-neutral-800">
                {suggestions.map((s, idx) => (
                  <div
                    key={idx}
                    className="py-2 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-neutral-300"
                  >
                    <span>{s.text}</span>
                    {s.actionLabel && s.onClick && (
                      <button
                        type="button"
                        onClick={s.onClick}
                        className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
                      >
                        {s.actionLabel}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
            <KpiCard
              label={`Net Sales (${data.invoices.length})`}
              value={formatRupees(data.totalSales)}
              sub={`${metrics.regularCount} regular bills`}
              onClick={() => setActiveTab('sales')}
              darkValueClass="dark:text-sky-400"
            />
            <KpiCard
              label={data.totalDue < 0 ? 'Net Bill Credit' : 'Net Bill Due'}
              value={formatRupees(data.totalDue)}
              sub={
                data.totalDue < 0
                  ? 'Credits exceed unpaid'
                  : `${metrics.unpaidCount} unpaid bills`
              }
              onClick={() => setActiveTab('sales')}
              darkValueClass={data.totalDue < 0 ? 'dark:text-amber-400' : 'dark:text-red-400'}
            />
            <KpiCard
              label={`Payments (${data.payments.length})`}
              value={formatRupees(data.paymentsOnlyTotal)}
              sub="Collected on account"
              onClick={() => setActiveTab('payments')}
              darkValueClass="dark:text-emerald-400"
            />
            <KpiCard
              label={`Purchases (${data.purchases.length})`}
              value={formatRupees(data.totalPurchases)}
              sub={
                metrics.purchaseBalance > 0
                  ? `Balance ${formatRupees(metrics.purchaseBalance)}`
                  : 'All settled'
              }
              onClick={() => setActiveTab('purchases')}
              darkValueClass="dark:text-amber-400"
            />
            <KpiCard
              label={`Expenses (${rangeExpenses.length})`}
              value={formatRupees(expensesTotal)}
              sub={rangeReturns.length ? `Returns: ${formatRupees(returnsTotal)}` : 'No returns'}
              onClick={() => setActiveTab('expenses')}
              className="col-span-2 lg:col-span-1"
              darkValueClass="dark:text-rose-400"
            />
          </div>

          {/* Cash Flow Snapshot */}
          <Card className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-neutral-400">Cash inflow (spot + payments)</div>
              <div className="font-mono tabular-nums text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                {formatRupees(metrics.cashInflow)}
              </div>
            </div>
            <div className="sm:border-l sm:border-slate-100 sm:dark:border-neutral-800 sm:pl-4">
              <div className="text-xs text-slate-500 dark:text-neutral-400">Cash outflow (purchases + expenses)</div>
              <div className="font-mono tabular-nums text-lg font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                {formatRupees(metrics.cashOutflow)}
              </div>
            </div>
            <div className="sm:border-l sm:border-slate-100 sm:dark:border-neutral-800 sm:pl-4">
              <div className="text-xs text-slate-500 dark:text-neutral-400">Net cash position</div>
              <div
                className={`font-mono tabular-nums text-lg font-bold mt-0.5 ${
                  metrics.netCash >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatRupees(metrics.netCash)}
              </div>
            </div>
          </Card>

          {/* Detailed Preview Tabs + Export Bar */}
          <Card className="p-0 overflow-hidden">
            <div className="px-4 pt-3 pb-3 border-b border-slate-100 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-neutral-800/80 rounded-lg overflow-x-auto">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      activeTab === t.id
                        ? 'bg-white dark:bg-neutral-950 text-emerald-800 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
                    }`}
                  >
                    {t.label} <span className="tabular-nums opacity-70">({t.count})</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Filter ${activeTab}...`}
                  className="w-full sm:w-48 !min-h-[34px] !py-1.5 text-xs"
                />
                <Button variant="secondary" size="sm" onClick={exportActiveCsv}>
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  CSV
                </Button>
                <Button variant="primary" size="sm" onClick={exportActivePdf}>
                  <FileDown className="w-3.5 h-3.5" />
                  PDF
                </Button>
              </div>
            </div>

            {/* Payment mode breakdown strip when viewing Payments */}
            {activeTab === 'payments' && metrics.modeTotals.length > 0 && (
              <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-neutral-900/50 border-b border-slate-100 dark:border-neutral-800 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
                <span className="text-slate-500 dark:text-neutral-400 font-medium">By mode:</span>
                {metrics.modeTotals.map(([mode, total]) => (
                  <span key={mode} className="tabular-nums text-slate-700 dark:text-neutral-200">
                    {mode}: <strong className="font-mono font-semibold">{formatRupees(total)}</strong>
                  </span>
                ))}
              </div>
            )}

            {/* Tab Tables */}
            {activeTab === 'sales' &&
              (filteredInvoices.length === 0 ? (
                <EmptyState title="No sales invoices in this range" />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
                          <th className="text-left px-4 py-3 font-medium">Invoice #</th>
                          <th className="text-left px-4 py-3 font-medium">Date</th>
                          <th className="text-left px-4 py-3 font-medium">Customer</th>
                          <th className="text-right px-4 py-3 font-medium">Total</th>
                          <th className="text-right px-4 py-3 font-medium">Paid</th>
                          <th className="text-right px-4 py-3 font-medium">Due</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                        {filteredInvoices.slice(0, visibleCount).map((inv) => (
                          <tr
                            key={inv.id}
                            onClick={() => {
                              window.location.hash = `#/invoice/${inv.id}`;
                            }}
                            className="hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60 cursor-pointer transition-colors"
                          >
                            <td className="px-4 py-3 font-mono text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                              {inv.invoice_no}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                              {fmtDate(inv.invoice_date)}
                            </td>
                            <td className="px-4 py-3 truncate max-w-[200px]">{inv.customerName}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                              {formatRupees(inv.total)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              {formatRupees(inv.paid)}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                                Number(inv.due) > 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : Number(inv.due) < 0
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-neutral-400'
                              }`}
                            >
                              {formatRupees(inv.due)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <LoadMoreBar
                    shown={visibleCount}
                    total={filteredInvoices.length}
                    label="invoices"
                    onLoadMore={loadMore}
                  />
                </>
              ))}

            {activeTab === 'payments' &&
              (filteredPayments.length === 0 ? (
                <EmptyState title="No payments collected in this range" />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
                          <th className="text-left px-4 py-3 font-medium">Date</th>
                          <th className="text-left px-4 py-3 font-medium">Customer</th>
                          <th className="text-left px-4 py-3 font-medium">Mode</th>
                          <th className="text-left px-4 py-3 font-medium">Notes</th>
                          <th className="text-right px-4 py-3 font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                        {filteredPayments.slice(0, visibleCount).map((p) => (
                          <tr key={p.id} className="hover:bg-emerald-50/40 dark:hover:bg-neutral-800/40">
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                              {fmtDate(p.payment_date)}
                            </td>
                            <td className="px-4 py-3 font-medium">
                              {p.customer_id ? (
                                <a
                                  href={`#/customer/${p.customer_id}`}
                                  className="text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  {p.customerName}
                                </a>
                              ) : (
                                p.customerName
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs uppercase text-slate-600 dark:text-neutral-300">
                              {p.mode || 'CASH'}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 max-w-[220px] truncate">
                              {p.notes || '-'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                              {formatRupees(p.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <LoadMoreBar
                    shown={visibleCount}
                    total={filteredPayments.length}
                    label="payments"
                    onLoadMore={loadMore}
                  />
                </>
              ))}

            {activeTab === 'purchases' &&
              (filteredPurchases.length === 0 ? (
                <EmptyState title="No supplier purchases in this range" />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
                          <th className="text-left px-4 py-3 font-medium">Bill #</th>
                          <th className="text-left px-4 py-3 font-medium">Date</th>
                          <th className="text-left px-4 py-3 font-medium">Supplier</th>
                          <th className="text-right px-4 py-3 font-medium">Total</th>
                          <th className="text-right px-4 py-3 font-medium">Paid</th>
                          <th className="text-right px-4 py-3 font-medium">Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                        {filteredPurchases.slice(0, visibleCount).map((b) => (
                          <tr
                            key={b.id}
                            onClick={() => {
                              window.location.hash = `#/supplier/${b.supplier_id}`;
                            }}
                            className="hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60 cursor-pointer transition-colors"
                          >
                            <td className="px-4 py-3 font-mono text-xs sm:text-sm font-medium whitespace-nowrap">
                              {b.bill_no}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                              {fmtDate(b.bill_date)}
                            </td>
                            <td className="px-4 py-3 text-emerald-700 dark:text-emerald-400 font-medium">
                              {b.supplierName}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              {formatRupees(b.total)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              {formatRupees(b.paid)}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                                Number(b.balance) > 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-neutral-400'
                              }`}
                            >
                              {formatRupees(b.balance)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <LoadMoreBar
                    shown={visibleCount}
                    total={filteredPurchases.length}
                    label="purchase bills"
                    onLoadMore={loadMore}
                  />
                </>
              ))}

            {activeTab === 'returns' &&
              (filteredReturns.length === 0 ? (
                <EmptyState title="No returns in this range" />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
                          <th className="text-left px-4 py-3 font-medium">Date</th>
                          <th className="text-left px-4 py-3 font-medium">Invoice</th>
                          <th className="text-left px-4 py-3 font-medium">Customer</th>
                          <th className="text-left px-4 py-3 font-medium">Product</th>
                          <th className="text-right px-4 py-3 font-medium">Qty</th>
                          <th className="text-right px-4 py-3 font-medium">Refund</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                        {filteredReturns.slice(0, visibleCount).map((r) => (
                          <tr key={r.id} className="hover:bg-emerald-50/40 dark:hover:bg-neutral-800/40">
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                              {fmtDate(r.return_date)}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs">{r.invoiceNo || '-'}</td>
                            <td className="px-4 py-3">{r.customerName}</td>
                            <td className="px-4 py-3">
                              <div className="font-medium">{r.product_name}</div>
                              {r.reason && (
                                <div className="text-xs text-slate-500 dark:text-neutral-400">
                                  {r.reason}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                              {r.qty} {r.unit}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                              {formatRupees(r.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <LoadMoreBar
                    shown={visibleCount}
                    total={filteredReturns.length}
                    label="returns"
                    onLoadMore={loadMore}
                  />
                </>
              ))}

            {activeTab === 'expenses' &&
              (filteredExpenses.length === 0 ? (
                <EmptyState title="No expenses in this range" />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
                          <th className="text-left px-4 py-3 font-medium">Date</th>
                          <th className="text-left px-4 py-3 font-medium">Category</th>
                          <th className="text-left px-4 py-3 font-medium">Notes</th>
                          <th className="text-right px-4 py-3 font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                        {filteredExpenses.slice(0, visibleCount).map((e) => (
                          <tr key={e.id} className="hover:bg-emerald-50/40 dark:hover:bg-neutral-800/40">
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                              {fmtDate(e.expense_date)}
                            </td>
                            <td className="px-4 py-3 font-medium">{e.category || 'General'}</td>
                            <td className="px-4 py-3 text-xs text-slate-500 dark:text-neutral-400 max-w-[260px] truncate">
                              {e.notes || '-'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                              {formatRupees(e.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <LoadMoreBar
                    shown={visibleCount}
                    total={filteredExpenses.length}
                    label="expenses"
                    onLoadMore={loadMore}
                  />
                </>
              ))}
          </Card>

          {/* One-click quick PDF shortcuts */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-neutral-400">
            <span>Quick PDF downloads:</span>
            <Button variant="ghost" size="sm" onClick={exportSalesPdf}>
              Sales PDF
            </Button>
            <Button variant="ghost" size="sm" onClick={exportPaymentsPdf}>
              Payments PDF
            </Button>
            <Button variant="ghost" size="sm" onClick={exportPurchasesPdf}>
              Purchases PDF
            </Button>
            <Button variant="ghost" size="sm" onClick={exportReturnsPdf}>
              Returns PDF
            </Button>
            <Button variant="ghost" size="sm" onClick={exportExpensesPdf}>
              Expenses PDF
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
