import { useCallback, useEffect, useState } from 'react';
import { FileDown, Printer } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, todayStr } from '../shared/formatters.ts';
import type { RangeReportResponse } from '../shared/types.ts';
import { Button, Card, Input, KpiCard, Label, LoadingState, PageHeader } from '../components/ui/Primitives.tsx';

export function ReportsPage() {
  const { settings, toast } = useApp();
  const today = todayStr();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<RangeReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<RangeReportResponse>(
        `/api/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
      );
      setData(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading reports', 'error');
    } finally {
      setLoading(false);
    }
  }, [from, to, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  function exportSales() {
    if (!data) return;
    downloadPdfReport(
      settings,
      `Sales Report (${fmtDate(from)} - ${fmtDate(to)})`,
      [
        ['Total Sales', formatRupees(data.totalSales)],
        ['Paid', formatRupees(data.totalPaid)],
        ['Due', formatRupees(data.totalDue)],
      ],
      [
        {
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
      ]
    );
  }

  function exportPayments() {
    if (!data) return;
    downloadPdfReport(
      settings,
      `Payments Report (${fmtDate(from)} - ${fmtDate(to)})`,
      [['Payments Collected', formatRupees(data.paymentsOnlyTotal)]],
      [
        {
          head: ['Date', 'Customer', 'Mode', 'Amount', 'Notes'],
          rows: data.payments.map((p) => [
            fmtDate(p.payment_date),
            p.customerName,
            p.mode.toUpperCase(),
            formatRupees(p.amount),
            p.notes || '-',
          ]),
        },
      ]
    );
  }

  function exportPurchases() {
    if (!data) return;
    downloadPdfReport(
      settings,
      `Purchase Report (${fmtDate(from)} - ${fmtDate(to)})`,
      [['Total Purchases', formatRupees(data.totalPurchases)]],
      [
        {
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
      ]
    );
  }

  function printAll() {
    if (!data) return;
    printReport(
      settings,
      `Complete Report (${fmtDate(from)} - ${fmtDate(to)})`,
      [
        ['Sales', formatRupees(data.totalSales)],
        ['Collected', formatRupees(data.totalPaid)],
        ['Payments Only', formatRupees(data.paymentsOnlyTotal)],
        ['Purchases', formatRupees(data.totalPurchases)],
      ],
      [
        {
          title: 'Sales Invoices',
          head: ['Invoice', 'Date', 'Customer', 'Total', 'Due'],
          rows: data.invoices.map((i) => [
            i.invoice_no,
            fmtDate(i.invoice_date),
            i.customerName,
            formatRupees(i.total),
            formatRupees(i.due),
          ]),
        },
        {
          title: 'Payments',
          head: ['Date', 'Customer', 'Mode', 'Amount'],
          rows: data.payments.map((p) => [fmtDate(p.payment_date), p.customerName, p.mode, formatRupees(p.amount)]),
        },
        {
          title: 'Purchases',
          head: ['Bill #', 'Date', 'Supplier', 'Total', 'Balance'],
          rows: data.purchases.map((b) => [b.bill_no, fmtDate(b.bill_date), b.supplierName, formatRupees(b.total), formatRupees(b.balance)]),
        },
      ]
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Reports" subtitle="Download PDF or print complete summaries for any date range" />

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
          <Button size="sm" variant="ghost" onClick={() => { const t = todayStr(); setFrom(t); setTo(t); }}>Today</Button>
          <Button size="sm" variant="ghost" onClick={() => { const t = todayStr(); setFrom(`${t.slice(0, 7)}-01`); setTo(t); }}>Month</Button>
          <Button size="sm" variant="ghost" onClick={() => { const t = todayStr(); setFrom(`${t.slice(0, 4)}-01-01`); setTo(t); }}>Year</Button>
        </div>
      </Card>

      {loading ? (
        <LoadingState label="Preparing reports..." />
      ) : !data ? null : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label={`Sales (${data.invoices.length})`}
              value={formatRupees(data.totalSales)}
              darkValueClass="dark:text-sky-400"
            />
            <KpiCard
              label="Due from Range"
              value={formatRupees(data.totalDue)}
              darkValueClass="dark:text-red-400"
            />
            <KpiCard
              label={`Payments (${data.payments.length})`}
              value={formatRupees(data.paymentsOnlyTotal)}
              darkValueClass="dark:text-emerald-400"
            />
            <KpiCard
              label={`Purchases (${data.purchases.length})`}
              value={formatRupees(data.totalPurchases)}
              darkValueClass="dark:text-amber-400"
            />
          </div>

          <Card className="flex flex-wrap gap-2.5">
            <Button onClick={exportSales}>
              <FileDown className="w-4 h-4" />
              Sales PDF
            </Button>
            <Button variant="secondary" onClick={exportPayments}>
              <FileDown className="w-4 h-4" />
              Payments PDF
            </Button>
            <Button variant="secondary" onClick={exportPurchases}>
              <FileDown className="w-4 h-4" />
              Purchase PDF
            </Button>
            <Button variant="ghost" onClick={printAll}>
              <Printer className="w-4 h-4" />
              Print All
            </Button>
          </Card>
        </>
      )}
    </div>
  );
}
