import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, Bluetooth, Copy, FileDown, MessageCircle, Printer, Share2, Trash2, Usb, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { seasonLabelForId } from '../shared/seasons.ts';
import { downloadInvoice58mmPdf, printReport } from '../lib/reports.ts';
import { buildEscPosInvoiceBytes, getConnectedBluetoothName, isBluetoothSupported, isSerialSupported, printViaBluetooth, printViaSerial } from '../lib/escpos.ts';
import { buildEscPosInvoiceText, printThermal58mm, shareElementAsImage } from '../lib/printer.ts';
import {
  buildInvoiceWhatsAppMessage,
  buildUpiLink,
  buildWhatsAppLink,
  formatInrNumber,
  formatInvoiceQty,
  formatRupees,
  formatUnitRate,
  productLineLabel,
  txDateTime,
} from '../shared/formatters.ts';
import type { Customer, Invoice, InvoiceItem } from '../shared/types.ts';
import { Button, Card, EmptyState, LoadingState, PageHeader } from '../components/ui/Primitives.tsx';

export function InvoiceViewPage({
  invoiceId,
  autoPrint = false,
}: {
  invoiceId: string;
  autoPrint?: boolean;
}) {
  const { settings, toast, confirmAction } = useApp();
  const { seasons, seasonsConfigured, assignRecordSeason, seasonVersion } = useSeason();
  const receiptRef = useRef<HTMLDivElement>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [qrUrl, setQrUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [btPrinting, setBtPrinting] = useState(false);
  const [showBtHelp, setShowBtHelp] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{
        invoice: Invoice;
        items: InvoiceItem[];
        customer: Customer | null;
      }>(`/api/invoices/${invoiceId}`);
      setInvoice(res.invoice);
      setItems(res.items);
      setCustomer(res.customer);
      if (Number(res.invoice.due) > 0 && settings.upi) {
        const url = await QRCode.toDataURL(
          buildUpiLink(settings, Number(res.invoice.due), `Invoice ${res.invoice.invoice_no}`),
          { width: 200, margin: 1 }
        );
        setQrUrl(url);
      } else {
        setQrUrl('');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invoice not found', 'error');
      setInvoice(null);
    } finally {
      setLoading(false);
    }
  }, [invoiceId, settings, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  const handlePrint58mm = useCallback(() => {
    if (!invoice) return;
    void printThermal58mm(settings, invoice, items, customer, qrUrl);
  }, [settings, invoice, items, customer, qrUrl]);

  const handlePrintBluetooth = useCallback(async () => {
    if (!invoice || btPrinting) return;
    if (!isBluetoothSupported()) {
      setShowBtHelp(true);
      return;
    }
    setBtPrinting(true);
    try {
      const bytes = await buildEscPosInvoiceBytes(settings, invoice, items, customer, qrUrl);
      const name = await printViaBluetooth(bytes);
      toast(`Printed to ${name}`, 'success');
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
  }, [invoice, btPrinting, settings, items, customer, qrUrl, toast]);

  const handlePrintSerial = useCallback(async () => {
    if (!invoice || btPrinting) return;
    setBtPrinting(true);
    try {
      const bytes = await buildEscPosInvoiceBytes(settings, invoice, items, customer, qrUrl);
      await printViaSerial(bytes);
      toast('Sent to thermal printer', 'success');
      setShowBtHelp(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'COM/USB print failed';
      if (!/cancel|abort|no port selected/i.test(msg)) {
        toast(msg, 'error');
      }
    } finally {
      setBtPrinting(false);
    }
  }, [invoice, btPrinting, settings, items, customer, qrUrl, toast]);

  useEffect(() => {
    if (!loading && invoice && autoPrint) {
      const t = setTimeout(() => handlePrint58mm(), 350);
      return () => clearTimeout(t);
    }
  }, [loading, invoice, autoPrint, handlePrint58mm]);

  async function handleCopyText() {
    if (!invoice) return;
    try {
      const txt = buildEscPosInvoiceText(settings, invoice, items, customer);
      await navigator.clipboard.writeText(txt);
      toast('58mm receipt text copied', 'success');
    } catch {
      toast('Could not copy to clipboard', 'error');
    }
  }

  async function handleSharePng() {
    if (!invoice || !receiptRef.current) return;
    try {
      const mode = await shareElementAsImage(
        receiptRef.current,
        `${invoice.invoice_no}.png`,
        `Invoice ${invoice.invoice_no}`
      );
      if (mode === 'downloaded') toast('Receipt image downloaded', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Image export failed', 'error');
    }
  }

  function handlePrintA4() {
    if (!invoice) return;
    const kpis: [string, string | number][] = [
      ['Invoice #', invoice.invoice_no],
      ['Customer', customer?.name || 'Walk-in'],
      ['Total', formatRupees(invoice.total)],
      ['Due', formatRupees(invoice.due)],
    ];
    const tables = [
      {
        title: `Date: ${txDateTime(invoice as unknown as Record<string, unknown>, 'invoice_date')}`,
        head: ['Item', 'Qty', 'Rate', 'Amount'],
        rows: items.map((it) => [
          productLineLabel(it),
          formatInvoiceQty(it.qty, it.unit),
          `₹${formatUnitRate(it.price)}`,
          formatRupees(it.total),
        ]),
      },
    ];
    printReport(settings, `Invoice ${invoice.invoice_no}`, kpis, tables);
  }

  async function handleDelete() {
    if (!invoice) return;
    const ok = await confirmAction({
      title: 'Delete invoice',
      message: `Delete ${invoice.invoice_no}? Stock will be restored automatically.`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/invoices/${invoice.id}`);
      toast('Invoice deleted', 'success');
      window.location.hash = '#/invoices';
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  if (loading) return <LoadingState label="Loading invoice..." />;
  if (!invoice) {
    return (
      <Card>
        <EmptyState
          title="Invoice not found"
          action={
            <Button
              size="sm"
              onClick={() => {
                window.location.hash = '#/invoices';
              }}
            >
              Back to Invoices
            </Button>
          }
        />
      </Card>
    );
  }

  const waLink = customer?.phone
    ? buildWhatsAppLink(
        customer.phone,
        buildInvoiceWhatsAppMessage(
          settings,
          customer.name,
          invoice.invoice_no,
          Number(invoice.total),
          Number(invoice.due),
          customer.share_token
        )
      )
    : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print">
        <PageHeader
          title={`Invoice ${invoice.invoice_no}`}
          subtitle={[
            txDateTime(invoice as unknown as Record<string, unknown>, 'invoice_date'),
            seasonsConfigured ? seasonLabelForId(invoice.season_id || 'untagged', seasons) : '',
          ]
            .filter(Boolean)
            .join(' · ')}
          actions={
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  window.location.hash = '#/invoices';
                }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handlePrintBluetooth()}
                disabled={btPrinting}
                title={getConnectedBluetoothName() ? `Connected: ${getConnectedBluetoothName()}` : 'Print directly to 58mm Bluetooth thermal printer'}
              >
                <Bluetooth className="w-3.5 h-3.5" />
                {btPrinting ? 'Printing...' : 'BT Print'}
              </Button>
              <Button variant="secondary" size="sm" onClick={handlePrint58mm}>
                <Printer className="w-3.5 h-3.5" />
                58mm Print
              </Button>
              <Button variant="secondary" size="sm" onClick={handlePrintA4}>
                <Printer className="w-3.5 h-3.5" />
                A4 Print
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void downloadInvoice58mmPdf(settings, invoice, items, customer)}
              >
                <FileDown className="w-3.5 h-3.5" />
                58mm PDF
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void handleSharePng()}>
                <Share2 className="w-3.5 h-3.5" />
                Share PNG
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void handleCopyText()}>
                <Copy className="w-3.5 h-3.5" />
                Copy Text
              </Button>
              {waLink && (
                <a
                  href={waLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg min-h-[32px] bg-emerald-700 hover:bg-emerald-800 text-white"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp
                </a>
              )}
              <Button variant="danger" size="sm" onClick={() => void handleDelete()}>
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </Button>
            </>
          }
        />
        {seasonsConfigured && seasons.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-medium">Season:</span>
            <select
              value={invoice.season_id ?? '__NONE__'}
              onChange={(e) => {
                const val = e.target.value === '__NONE__' ? null : e.target.value;
                void assignRecordSeason('invoices', invoice.id, val, invoice.season_id ?? null).then(() =>
                  void load()
                );
              }}
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-800 dark:text-slate-100"
            >
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.status === 'active' ? '(Active)' : ''}
                </option>
              ))}
              <option value="__NONE__">Off-Season / Untagged</option>
            </select>
          </div>
        )}
      </div>

      {/* 58mm thermal receipt container */}
      <div className="flex justify-center">
        <div
          id="print-area"
          ref={receiptRef}
          className="w-full max-w-[380px] bg-white text-slate-900 border border-slate-200 rounded-xl p-5 font-mono text-xs leading-relaxed shadow-sm"
        >
          <div className="text-center border-b border-dashed border-slate-300 pb-3 mb-3">
            {settings.logo && (
              <img
                src={settings.logo}
                alt="Shop logo"
                className="h-14 mx-auto mb-2 object-contain"
              />
            )}
            <div className="text-base font-bold font-display">{settings.shop_name}</div>
            <div>{settings.owner_name}</div>
            <div className="text-[11px] text-slate-600">{settings.address}</div>
            {settings.phone && <div>Ph: {settings.phone}</div>}
            <div className="text-[11px] text-slate-600">License: {settings.license}</div>
          </div>

          <div className="space-y-0.5 border-b border-dashed border-slate-300 pb-3 mb-3">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Invoice:</span>
              <span className="font-bold">{invoice.invoice_no}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Date:</span>
              <span>{txDateTime(invoice as unknown as Record<string, unknown>, 'invoice_date')}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Customer:</span>
              <span className="font-medium text-right">{customer?.name || 'Walk-in'}</span>
            </div>
            {customer?.phone && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Phone:</span>
                <span>{customer.phone}</span>
              </div>
            )}
          </div>

          <table className="w-full text-[11px] border-b border-dashed border-slate-300 mb-3">
            <thead>
              <tr className="border-b border-slate-300 text-left">
                <th className="py-1.5 font-semibold">Item</th>
                <th className="py-1.5 text-right font-semibold">Qty</th>
                <th className="py-1.5 text-right font-semibold">Amt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-2 text-center text-slate-500">
                    {invoice.notes || 'Balance adjustment entry'}
                  </td>
                </tr>
              ) : (
                items.map((it, idx) => (
                  <tr key={it.id || idx}>
                    <td className="py-1.5 pr-2">
                      <div className="font-medium">{productLineLabel(it)}</div>
                      <div className="text-[10px] text-slate-500">
                        @ {formatUnitRate(it.price)}
                      </div>
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap align-top">
                      {formatInvoiceQty(it.qty, it.unit)}
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap align-top tabular-nums font-medium">
                      {Number(it.total).toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <div className="space-y-1 text-right tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500">Subtotal:</span>
              <span>₹{formatInrNumber(invoice.subtotal)}</span>
            </div>
            {Number(invoice.discount) > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Discount:</span>
                <span>-₹{formatInrNumber(invoice.discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold border-t border-slate-300 pt-1.5">
              <span>Total:</span>
              <span>₹{formatInrNumber(invoice.total)}</span>
            </div>
            <div className="flex justify-between text-emerald-700">
              <span>Paid:</span>
              <span>₹{formatInrNumber(invoice.paid)}</span>
            </div>
            <div className="flex justify-between font-bold text-red-600">
              <span>Due:</span>
              <span>₹{formatInrNumber(invoice.due)}</span>
            </div>
          </div>

          {invoice.notes && (
            <div className="mt-3 pt-2 border-t border-dashed border-slate-300 text-[11px] text-slate-600">
              Note: {invoice.notes}
            </div>
          )}

          {qrUrl && (
            <div className="mt-4 pt-3 border-t border-dashed border-slate-300 text-center">
              <div className="font-bold text-xs mb-1">Scan to Pay via UPI</div>
              <img src={qrUrl} alt="UPI QR code" className="w-36 h-36 mx-auto my-1" />
              <div className="text-[11px] text-slate-600">{settings.upi}</div>
              <div className="font-bold mt-0.5">{formatRupees(invoice.due)}</div>
            </div>
          )}

          <div className="mt-4 pt-2 border-t border-dashed border-slate-300 text-center text-[11px] text-slate-500">
            Thank you! Visit again.
          </div>
        </div>
      </div>

      {showBtHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-label="58mm Bluetooth printer options"
        >
          <div className="w-full max-w-sm rounded-xl bg-white border border-slate-200 shadow-xl p-5 text-slate-900">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h2 className="text-base font-semibold">Print to 58mm Bluetooth Printer</h2>
                <p className="text-xs text-slate-600 mt-1">
                  {isBluetoothSupported()
                    ? 'Choose how your thermal printer is connected.'
                    : 'Your browser has direct Bluetooth turned off (common in Brave). Use Google Chrome or Microsoft Edge for one-click Bluetooth printing.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBtHelp(false)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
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
                  onClick={() => void handlePrintBluetooth()}
                  disabled={btPrinting}
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  Connect Bluetooth (BLE)
                </Button>
              )}
              {isSerialSupported() && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handlePrintSerial()}
                  disabled={btPrinting}
                >
                  <Usb className="w-3.5 h-3.5" />
                  Classic Bluetooth COM / USB
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowBtHelp(false);
                  handlePrint58mm();
                }}
              >
                <Printer className="w-3.5 h-3.5" />
                Open System Print Dialog
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
