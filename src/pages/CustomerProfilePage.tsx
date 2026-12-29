import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, Bluetooth, FileDown, MessageCircle, Share2, Printer, Usb, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport, shareCustomerStatementPdf } from '../lib/reports.ts';
import {
  buildEscPosStatementBytes,
  getConnectedBluetoothName,
  isBluetoothSupported,
  isSerialSupported,
  printViaBluetooth,
  printViaSerial,
} from '../lib/escpos.ts';
import { buildEscPosStatementText } from '../lib/printer.ts';
import {
  buildDueReminderMessage,
  buildShareUrl,
  buildUpiLink,
  buildWhatsAppLink,
  enteredOnLabel,
  fmtDate,
  formatRupees,
  todayStr,
  txDateTime,
} from '../shared/formatters.ts';
import { SEASON_ALL, computeCustomerSeasonTotals, filterBySeason } from '../shared/seasons.ts';
import type { Customer, Invoice, Payment, PaymentMode, StatementEntry } from '../shared/types.ts';
import { SeasonOverrideSelect } from '../components/ui/SeasonControls.tsx';
import {
  Button,
  Card,
  DateTimeFields,
  EmptyState,
  Input,
  KpiCard,
  Label,
  LoadingState,
  Modal,
  PageHeader,
  ReportActions,
  Select,
} from '../components/ui/Primitives.tsx';
import { CustomerFormModal } from './CustomersPage.tsx';

export function CustomerProfilePage({ id }: { id: string }) {
  const { settings, toast, confirmAction } = useApp();
  const { seasons, selectedSeason, selectedSeasonLabel, seasonsConfigured, seasonVersion, ensureSeasonOrPrompt, pushUndo } = useSeason();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [statement, setStatement] = useState<StatementEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [editOpen, setEditOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [editingPay, setEditingPay] = useState<Payment | null>(null);
  const [oldDueOpen, setOldDueOpen] = useState(false);
  const [btPrinting, setBtPrinting] = useState(false);
  const [showBtHelp, setShowBtHelp] = useState(false);

  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('cash');
  const [payDate, setPayDate] = useState(todayStr());
  const [payTime, setPayTime] = useState('');
  const [paySeasonOverride, setPaySeasonOverride] = useState<string | null | undefined>(undefined);

  const [oldDueAmount, setOldDueAmount] = useState('');
  const [oldDueDate, setOldDueDate] = useState(todayStr());
  const [oldDueTime, setOldDueTime] = useState('');
  const [oldDueSeasonOverride, setOldDueSeasonOverride] = useState<string | null | undefined>(undefined);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{
        customer: Customer;
        invoices: Invoice[];
        payments: Payment[];
        statement: StatementEntry[];
      }>(`/api/customers/${id}`);
      setCustomer(res.customer);
      setInvoices(res.invoices);
      setPayments(res.payments);
      setStatement(res.statement);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Customer not found', 'error');
    } finally {
      setLoading(false);
    }
  }, [id, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      if (!customer) return;
      setEditingPay(null);
      setPayAmount('');
      setPayMode('cash');
      setPayDate(todayStr());
      setPayTime('');
      setPaySeasonOverride(
        seasonsConfigured && selectedSeason !== SEASON_ALL && selectedSeason !== 'untagged'
          ? selectedSeason
          : undefined
      );
      setPayOpen(true);
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, [customer, seasonsConfigured, selectedSeason]);

  if (loading) return <LoadingState label="Loading customer..." />;
  if (!customer) return <EmptyState title="Customer not found" />;

  const shareUrl = buildShareUrl(customer.share_token);
  const showSeasonSplit = seasonsConfigured && selectedSeason !== SEASON_ALL;
  const seasonStats = showSeasonSplit
    ? computeCustomerSeasonTotals(invoices, payments, selectedSeason)
    : null;
  const displayedInvoices = showSeasonSplit ? filterBySeason(invoices, selectedSeason) : invoices;
  const displayedPayments = showSeasonSplit ? filterBySeason(payments, selectedSeason) : payments;
  const customerSeasonDueDetails: Record<string, string> = {};
  if (seasonsConfigured) {
    for (const s of seasons) {
      const tot = computeCustomerSeasonTotals(invoices, payments, s.id);
      customerSeasonDueDetails[s.id] = `Due ${formatRupees(tot.due)}`;
    }
    const untaggedTot = computeCustomerSeasonTotals(invoices, payments, 'untagged');
    if (untaggedTot.invoiceCount > 0 || untaggedTot.paymentCount > 0) {
      customerSeasonDueDetails['untagged'] = `Due ${formatRupees(untaggedTot.due)}`;
    }
  }

  async function savePayment(e: React.FormEvent) {
    e.preventDefault();
    const guard = await ensureSeasonOrPrompt('payment', paySeasonOverride);
    if (!guard.proceed) return;
    try {
      const payload: Record<string, unknown> = {
        customer_id: customer!.id,
        amount: Number(payAmount),
        mode: payMode,
        payment_date: payDate,
        tx_time: payTime,
        notes: '',
      };
      if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
      else if (paySeasonOverride !== undefined) payload.season_id = paySeasonOverride;

      if (editingPay) {
        const prev = editingPay;
        await api.put(`/api/payments/${editingPay.id}`, payload);
        pushUndo({
          label: `Edit payment ${formatRupees(prev.amount)}`,
          undo: async () => {
            await api.put(`/api/payments/${prev.id}`, {
              customer_id: prev.customer_id,
              amount: prev.amount,
              mode: prev.mode,
              payment_date: prev.payment_date,
              tx_time: prev.tx_time || '',
              notes: prev.notes || '',
              ...(prev.season_id !== undefined ? { season_id: prev.season_id } : {}),
            });
          },
        });
      } else {
        const created = await api.post<Payment>('/api/payments', payload);
        pushUndo({
          label: `Payment ${formatRupees(created.amount)} (${customer!.name})`,
          undo: async () => {
            await api.del(`/api/payments/${created.id}`);
          },
        });
      }
      toast(editingPay ? 'Payment updated' : 'Payment recorded', 'success');
      setPayOpen(false);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save payment', 'error');
    }
  }

  async function deletePayment(p: Payment) {
    const ok = await confirmAction({
      title: 'Confirm delete',
      message: `Delete payment of ${formatRupees(p.amount)}?`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/payments/${p.id}`);
      pushUndo({
        label: `Delete payment ${formatRupees(p.amount)}`,
        undo: async () => {
          await api.post('/api/payments', {
            customer_id: p.customer_id,
            amount: p.amount,
            mode: p.mode,
            payment_date: p.payment_date,
            tx_time: p.tx_time || '',
            notes: p.notes || '',
            ...(p.season_id !== undefined ? { season_id: p.season_id } : {}),
          });
        },
      });
      toast('Payment deleted', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  async function saveOldDue(e: React.FormEvent) {
    e.preventDefault();
    const guard = await ensureSeasonOrPrompt('old due', oldDueSeasonOverride);
    if (!guard.proceed) return;
    try {
      const payload: Record<string, unknown> = {
        amount: Number(oldDueAmount),
        invoice_date: oldDueDate,
        tx_time: oldDueTime,
      };
      if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
      else if (oldDueSeasonOverride !== undefined) payload.season_id = oldDueSeasonOverride;

      const created = await api.post<Invoice>(`/api/customers/${customer!.id}/old-due`, payload);
      pushUndo({
        label: `Old due ${formatRupees(oldDueAmount)} (${customer!.name})`,
        undo: async () => {
          await api.del(`/api/invoices/${created.id}`);
        },
      });
      toast('Old due added', 'success');
      setOldDueOpen(false);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add old due', 'error');
    }
  }

  async function copyShareLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast('Share link copied', 'success');
    } catch {
      toast('Could not copy link', 'error');
    }
  }

  async function handleShareStatementPdf(downloadOnly = false) {
    try {
      toast('Generating A4 PDF...', 'info');
      const result = await shareCustomerStatementPdf(settings, customer!, statement, {
        invoices,
        payments,
        downloadOnly,
      });
      toast(result === 'shared' ? 'Statement shared' : 'A4 Statement PDF downloaded', 'success');
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        toast(err instanceof Error ? err.message : 'Failed to generate PDF', 'error');
      }
    }
  }

  async function buildStatementBytes(): Promise<Uint8Array> {
    let qrDataUrl = '';
    if (Number(customer!.due) > 0 && settings.upi) {
      try {
        qrDataUrl = await QRCode.toDataURL(
          buildUpiLink(settings, Number(customer!.due), `Statement ${customer!.name}`),
          { width: 200, margin: 1 }
        );
      } catch {
        qrDataUrl = '';
      }
    }
    return buildEscPosStatementBytes(settings, customer!, invoices, payments, statement, qrDataUrl);
  }

  async function handlePrintBluetoothStatement() {
    if (!customer || btPrinting) return;
    if (!isBluetoothSupported()) {
      setShowBtHelp(true);
      return;
    }
    setBtPrinting(true);
    try {
      const bytes = await buildStatementBytes();
      const name = await printViaBluetooth(bytes);
      toast(`Statement printed to ${name}`, 'success');
      setShowBtHelp(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth print failed';
      if (!/cancel|abort|chosen/i.test(msg)) {
        toast(msg, 'error');
        setShowBtHelp(true);
      }
    } finally {
      setBtPrinting(false);
    }
  }

  async function handlePrintSerialStatement() {
    if (!customer || btPrinting) return;
    setBtPrinting(true);
    try {
      const bytes = await buildStatementBytes();
      await printViaSerial(bytes);
      toast('Statement sent to thermal printer', 'success');
      setShowBtHelp(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'COM/USB print failed';
      if (!/cancel|abort|no port selected/i.test(msg)) {
        toast(msg, 'error');
      }
    } finally {
      setBtPrinting(false);
    }
  }

  function handleCopyThermalStatement() {
    const text = buildEscPosStatementText(settings, customer!, statement);
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      toast('58mm statement text copied for thermal printer', 'success');
    } else {
      window.print();
    }
  }

  const kpis: [string, string | number][] = [
    ['Total Bought', formatRupees(customer.total_bought)],
    ['Total Paid', formatRupees(customer.total_paid)],
    ['Due', formatRupees(customer.due)],
    ['Rating', customer.rating],
    ['Joined', fmtDate(customer.joined_date)],
  ];
  const tables = [
    {
      title: 'Invoices',
      head: ['Invoice', 'Date', 'Total', 'Paid', 'Due'],
      rows: invoices.map((i) => [
        i.invoice_no,
        txDateTime(i as unknown as Record<string, unknown>, 'invoice_date'),
        formatRupees(i.total),
        formatRupees(i.paid),
        formatRupees(i.due),
      ]),
    },
    {
      title: 'Payments',
      head: ['Date', 'Amount', 'Mode', 'Notes'],
      rows: payments.map((p) => [
        txDateTime(p as unknown as Record<string, unknown>, 'payment_date'),
        formatRupees(p.amount),
        p.mode,
        p.notes || '',
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <a
        href="#/customers"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 w-fit"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to customers
      </a>

      <PageHeader
        title={customer.name}
        subtitle={[
          customer.phone ? `Ph: ${customer.phone}` : '',
          customer.farmer_id ? `Farmer ID: ${customer.farmer_id}` : '',
          customer.address || '',
          `Joined ${fmtDate(customer.joined_date)}`,
          `Rating ${customer.rating}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <ReportActions
              onPrint={() => printReport(settings, `Customer Statement - ${customer.name}`, kpis, tables)}
              onPdf={() => downloadPdfReport(settings, `Customer Statement - ${customer.name}`, kpis, tables)}
            />
            <Button
              size="sm"
              variant="primary"
              disabled={btPrinting}
              onClick={() => void handlePrintBluetoothStatement()}
              title={
                getConnectedBluetoothName()
                  ? `Connected: ${getConnectedBluetoothName()}`
                  : 'Print full statement to 58mm Bluetooth thermal printer'
              }
            >
              <Bluetooth className="w-3.5 h-3.5" />
              {btPrinting ? 'Printing...' : 'BT Print'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void handleShareStatementPdf(true)}>
              <FileDown className="w-3.5 h-3.5" />
              A4 PDF
            </Button>
            <Button size="sm" variant="secondary" onClick={handleCopyThermalStatement}>
              <Printer className="w-3.5 h-3.5" />
              58mm Text
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void handleShareStatementPdf(false)}>
              <Share2 className="w-3.5 h-3.5" />
              Share PDF
            </Button>
          </>
        }
      />

      <div className={`grid grid-cols-1 sm:grid-cols-2 ${showSeasonSplit ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3 sm:gap-4`}>
        <KpiCard
          label="Total bought"
          value={formatRupees(customer.total_bought)}
          sub={showSeasonSplit && seasonStats ? `${selectedSeasonLabel}: ${formatRupees(seasonStats.bought)}` : 'all time'}
          darkValueClass="dark:text-sky-400"
        />
        <KpiCard
          label="Total paid"
          value={formatRupees(customer.total_paid)}
          sub={showSeasonSplit && seasonStats ? `${selectedSeasonLabel}: ${formatRupees(seasonStats.paid)}` : 'all time'}
          darkValueClass="dark:text-emerald-400"
        />
        <KpiCard
          label="Overall Due"
          value={formatRupees(customer.due)}
          sub="Carried forward · real khata"
          darkValueClass="dark:text-red-400"
        />
        {showSeasonSplit && seasonStats && (
          <KpiCard
            label={`${selectedSeasonLabel} Due`}
            value={formatRupees(seasonStats.due)}
            sub={`This season billed minus paid`}
            darkValueClass="dark:text-amber-400"
          />
        )}
      </div>

      <Card className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)}>
          Edit
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void copyShareLink()}>
          Copy share link
        </Button>
        {customer.phone && (
          <a
            target="_blank"
            rel="noreferrer"
            href={buildWhatsAppLink(
              customer.phone,
              buildDueReminderMessage(settings, customer.name, customer.due, null, customer.share_token)
            )}
          >
            <Button size="sm" variant="primary">
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
            </Button>
          </a>
        )}
        <Button
          size="sm"
          variant="gold"
          onClick={() => {
            setOldDueAmount('');
            setOldDueDate(todayStr());
            setOldDueTime('');
            setOldDueSeasonOverride(undefined);
            setOldDueOpen(true);
          }}
        >
          + Old Due
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setEditingPay(null);
            setPayAmount('');
            setPayMode('cash');
            setPayDate(todayStr());
            setPayTime('');
            setPaySeasonOverride(
              seasonsConfigured && selectedSeason !== SEASON_ALL && selectedSeason !== 'untagged'
                ? selectedSeason
                : undefined
            );
            setPayOpen(true);
          }}
        >
          + Payment
        </Button>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <h2 className="font-display text-sm font-semibold mb-3">
            Invoices {showSeasonSplit ? `· ${selectedSeasonLabel}` : ''}
          </h2>
          {displayedInvoices.length === 0 ? (
            <EmptyState title={showSeasonSplit ? 'No invoices in this season' : 'No invoices yet'} />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {displayedInvoices.map((inv) => (
                <div key={inv.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <a
                      href={`#/invoice/${inv.id}`}
                      className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      {inv.invoice_no}
                    </a>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {txDateTime(inv as unknown as Record<string, unknown>, 'invoice_date')}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div>{formatRupees(inv.total)}</div>
                    <div className="text-xs text-red-600 dark:text-red-400">
                      Due {formatRupees(inv.due)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <h2 className="font-display text-sm font-semibold mb-3">
            Payments {showSeasonSplit ? `· ${selectedSeasonLabel}` : ''}
          </h2>
          {displayedPayments.length === 0 ? (
            <EmptyState title={showSeasonSplit ? 'No payments in this season' : 'No payments yet'} />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {displayedPayments.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                  <div>
                    <div className="font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                      {formatRupees(p.amount)}{' '}
                      <span className="font-sans text-xs font-normal text-slate-500">· {p.mode}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {txDateTime(p as unknown as Record<string, unknown>, 'payment_date')}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingPay(p);
                        setPayAmount(String(p.amount));
                        setPayMode(p.mode);
                        setPayDate(p.payment_date);
                        setPayTime(p.tx_time || '');
                        setPaySeasonOverride(p.season_id ?? undefined);
                        setPayOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 dark:text-red-400"
                      onClick={() => void deletePayment(p)}
                    >
                      Del
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card>
        <h2 className="font-display text-sm font-semibold mb-3">Statement (running balance)</h2>
        {statement.length === 0 ? (
          <EmptyState title="No transactions yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="text-left py-2 pr-3 font-medium">Date</th>
                  <th className="text-left py-2 pr-3 font-medium">Reference</th>
                  <th className="text-right py-2 pr-3 font-medium">Debit (Bill)</th>
                  <th className="text-right py-2 pr-3 font-medium">Credit (Payment)</th>
                  <th className="text-right py-2 font-medium">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {statement.map((row, idx) => (
                  <tr key={`${row.id}-${idx}`}>
                    <td className="py-2.5 pr-3 text-xs text-slate-500 tabular-nums">
                      {fmtDate(row.date)}
                    </td>
                    <td className="py-2.5 pr-3">
                      {row.type === 'Invoice' ? (
                        <a
                          href={`#/invoice/${row.id}`}
                          className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          {row.ref}
                        </a>
                      ) : (
                        row.ref
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {row.debit ? formatRupees(row.debit) : '-'}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {row.credit ? formatRupees(row.credit) : '-'}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono tabular-nums font-semibold ${
                        row.balance > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatRupees(row.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="text-center text-[11px] text-slate-400">
        {enteredOnLabel(customer.created_at)}
      </div>

      <CustomerFormModal
        open={editOpen}
        existing={customer}
        onClose={() => setEditOpen(false)}
        onSaved={() => void load()}
      />

      <Modal
        open={payOpen}
        title={editingPay ? 'Edit payment' : 'Record payment'}
        onClose={() => setPayOpen(false)}
        maxWidth="max-w-md"
      >
        <form onSubmit={(e) => void savePayment(e)} className="flex flex-col gap-3">
          <DateTimeFields
            date={payDate}
            time={payTime}
            onDateChange={setPayDate}
            onTimeChange={setPayTime}
            dateLabel="Payment Date"
          />
          <div>
            <Label>Amount (₹) *</Label>
            <Input
              type="number"
              step="0.01"
              required
              autoFocus
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
            />
          </div>
          <div>
            <Label>Mode</Label>
            <Select value={payMode} onChange={(e) => setPayMode(e.target.value as PaymentMode)}>
              <option value="cash">cash</option>
              <option value="upi">upi</option>
              <option value="bank">bank</option>
              <option value="cheque">cheque</option>
            </Select>
          </div>
          <SeasonOverrideSelect
            label="Payment for Season"
            autoLabel="Auto (by payment date)"
            optionDetails={customerSeasonDueDetails}
            helperText="Pick a previous season if this customer is paying last season's due. Overall Due always updates."
            value={paySeasonOverride}
            onChange={setPaySeasonOverride}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">{editingPay ? 'Update' : 'Save'}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={oldDueOpen}
        title="Add old due / opening balance"
        onClose={() => setOldDueOpen(false)}
        maxWidth="max-w-md"
      >
        <form onSubmit={(e) => void saveOldDue(e)} className="flex flex-col gap-3">
          <DateTimeFields
            date={oldDueDate}
            time={oldDueTime}
            onDateChange={setOldDueDate}
            onTimeChange={setOldDueTime}
            dateLabel="Date"
          />
          <div>
            <Label>Old due amount (₹) *</Label>
            <Input
              type="number"
              step="0.01"
              required
              autoFocus
              value={oldDueAmount}
              onChange={(e) => setOldDueAmount(e.target.value)}
            />
          </div>
          <SeasonOverrideSelect
            value={oldDueSeasonOverride}
            onChange={setOldDueSeasonOverride}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setOldDueOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Modal>

      {showBtHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-label="58mm Bluetooth printer options"
        >
          <div className="w-full max-w-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-5 text-slate-900 dark:text-slate-100">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h2 className="text-base font-semibold">Print Statement (58mm)</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  {isBluetoothSupported()
                    ? 'Choose how your thermal printer is connected.'
                    : 'Your browser has direct Bluetooth turned off (common in Brave). Use Google Chrome or Microsoft Edge for one-click Bluetooth printing.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBtHelp(false)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col gap-2">
              {isBluetoothSupported() && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={btPrinting}
                  onClick={() => void handlePrintBluetoothStatement()}
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  Connect Bluetooth (BLE)
                </Button>
              )}
              {isSerialSupported() && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={btPrinting}
                  onClick={() => void handlePrintSerialStatement()}
                >
                  <Usb className="w-3.5 h-3.5" />
                  Print via Classic BT / USB COM
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowBtHelp(false);
                  void handleShareStatementPdf(true);
                }}
              >
                <FileDown className="w-3.5 h-3.5" />
                Download A4 Statement PDF
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
