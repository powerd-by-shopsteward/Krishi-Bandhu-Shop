import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { SeasonOverrideSelect } from '../components/ui/SeasonControls.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, productLineLabel, todayStr } from '../shared/formatters.ts';
import type { Invoice, InvoiceItem, ReturnRecord } from '../shared/types.ts';
import {
  Button,
  Card,
  DateTimeFields,
  EmptyState,
  Input,
  Label,
  LoadingState,
  LoadMoreBar,
  PageHeader,
  ReportActions,
  useViewMode,
  useVisibleCount,
  ViewToggle,
} from '../components/ui/Primitives.tsx';
import { SearchSelect, type SearchSelectHandle, type SearchSelectOption } from '../components/ui/SearchSelect.tsx';

interface ReturnRow extends ReturnRecord {
  invoiceNo: string;
  customerName: string;
}

interface ReturnableInvoice extends Invoice {
  customerName: string;
  items: InvoiceItem[];
}

export function ReturnsPage({ autoNewReturn = false }: { autoNewReturn?: boolean }) {
  const { settings, toast, confirmAction } = useApp();
  const { selectedSeason, seasonVersion, ensureSeasonOrPrompt, pushUndo } = useSeason();
  const retUrl = `/api/returns?season=${encodeURIComponent(selectedSeason)}`;
  const cached = api.peek<{
    returns: ReturnRow[];
    returnableInvoices: ReturnableInvoice[];
    summary: { count: number; totalRefunded: number };
  }>(retUrl);
  const [returns, setReturns] = useState<ReturnRow[]>(() => cached?.returns || []);
  const [returnableInvoices, setReturnableInvoices] = useState<ReturnableInvoice[]>(
    () => cached?.returnableInvoices || []
  );
  const [summary, setSummary] = useState(() => cached?.summary || { count: 0, totalRefunded: 0 });
  const [loading, setLoading] = useState(() => !cached);
  const [viewMode, setViewMode] = useViewMode('returns', 'list');
  const { visibleCount, loadMore } = useVisibleCount(`returns-${selectedSeason}`);

  const [selectedInvId, setSelectedInvId] = useState('');
  const [selectedItemIdx, setSelectedItemIdx] = useState<number | null>(null);
  const [qty, setQty] = useState('1');
  const [amount, setAmount] = useState('0');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [seasonOverride, setSeasonOverride] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const invoicePickerRef = useRef<SearchSelectHandle>(null);

  useEffect(() => {
    const focusPicker = () => {
      invoicePickerRef.current?.open();
    };
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      focusPicker();
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, []);

  useEffect(() => {
    if (autoNewReturn && !loading) {
      requestAnimationFrame(() => invoicePickerRef.current?.open());
    }
  }, [autoNewReturn, loading]);

  const load = useCallback(async () => {
    if (!api.peek(retUrl)) setLoading(true);
    try {
      const res = await api.get<{
        returns: ReturnRow[];
        returnableInvoices: ReturnableInvoice[];
        summary: { count: number; totalRefunded: number };
      }>(retUrl);
      setReturns(res.returns);
      setReturnableInvoices(res.returnableInvoices);
      setSummary(res.summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading returns', 'error');
    } finally {
      setLoading(false);
    }
  }, [retUrl, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  const invoiceOptions: SearchSelectOption[] = useMemo(
    () =>
      returnableInvoices.map((inv) => ({
        id: inv.id,
        label: inv.invoice_no,
        sublabel: `${inv.customerName} · ${fmtDate(inv.invoice_date)}`,
        searchText: `${inv.invoice_no} ${inv.customerName}`,
        metaPrimary: formatRupees(inv.total),
      })),
    [returnableInvoices]
  );

  const selectedInvoice = useMemo(
    () => returnableInvoices.find((i) => i.id === selectedInvId) || null,
    [returnableInvoices, selectedInvId]
  );

  const selectedItem =
    selectedInvoice && selectedItemIdx !== null ? selectedInvoice.items[selectedItemIdx] || null : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInvoice || !selectedItem) {
      toast('Select an invoice and an item to return', 'error');
      return;
    }
    const guard = await ensureSeasonOrPrompt('return', seasonOverride);
    if (!guard.proceed) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        invoice_id: selectedInvoice.id,
        product_id: selectedItem.product_id,
        product_name: selectedItem.product_name,
        unit: selectedItem.unit || selectedItem.base_unit || 'unit',
        qty: Number(qty),
        amount: Number(amount),
        reason: reason.trim(),
        return_date: date,
        tx_time: time,
      };
      if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
      else if (seasonOverride !== undefined) payload.season_id = seasonOverride;

      const created = await api.post<ReturnRecord>('/api/returns', payload);
      pushUndo({
        label: `Return "${created.product_name}"`,
        undo: async () => {
          await api.del(`/api/returns/${created.id}`);
        },
      });
      toast('Return saved, stock restored, and credit note issued', 'success');
      setSelectedInvId('');
      setSelectedItemIdx(null);
      setQty('1');
      setAmount('0');
      setReason('');
      setSeasonOverride(undefined);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Return failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(r: ReturnRow) {
    const ok = await confirmAction({
      title: 'Delete return',
      message: `Delete return for "${r.product_name}" (${formatRupees(r.amount)})? Stock & RET- credit note will be reversed.`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/returns/${r.id}`);
      toast('Return deleted', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const kpis: [string, string | number][] = [
    ['Total Returns', summary.count],
    ['Total Refunded', formatRupees(summary.totalRefunded)],
  ];
  const tables = [
    {
      head: ['Date', 'Invoice', 'Customer', 'Product', 'Qty', 'Refund', 'Reason'],
      rows: returns.map((r) => [
        fmtDate(r.return_date),
        r.invoiceNo,
        r.customerName,
        r.product_name,
        `${r.qty} ${r.unit}`,
        formatRupees(r.amount),
        r.reason || '-',
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Returns & Refunds"
        subtitle={`${summary.count} returns · ${formatRupees(summary.totalRefunded)} refunded`}
        actions={
          <ReportActions
            onPrint={() => printReport(settings, 'Returns Report', kpis, tables)}
            onPdf={() => downloadPdfReport(settings, 'Returns Report', kpis, tables)}
          />
        }
      />

      <Card>
        <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100 mb-3">
          Record a Return
        </h2>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
          <div>
            <Label>Select Invoice *</Label>
            <SearchSelect
              ref={invoicePickerRef}
              items={invoiceOptions}
              value={selectedInvId}
              placeholder="Search invoice # or customer..."
              onSelect={(opt) => {
                setSelectedInvId(opt?.id || '');
                setSelectedItemIdx(null);
              }}
            />
          </div>

          {selectedInvoice && (
            <div>
              <Label>Pick Item to Return *</Label>
              {selectedInvoice.items.length === 0 ? (
                <p className="text-xs text-slate-500">This invoice has no line items.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {selectedInvoice.items.map((it, idx) => (
                    <label
                      key={it.id || idx}
                      className={`flex items-center justify-between gap-3 p-3 rounded-lg border cursor-pointer ${
                        selectedItemIdx === idx
                          ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="radio"
                          name="return_item"
                          checked={selectedItemIdx === idx}
                          onChange={() => {
                            setSelectedItemIdx(idx);
                            setQty(String(it.qty));
                            setAmount(String(it.total));
                          }}
                        />
                        <span className="text-sm font-medium truncate">{productLineLabel(it)}</span>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                        {it.qty} {it.unit} · {formatRupees(it.total)}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedItem && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label>Return Qty ({selectedItem.unit || 'unit'}) *</Label>
                  <Input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    className="font-mono tabular-nums"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Refund Amount (₹) *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    className="font-mono tabular-nums"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Reason</Label>
                  <Input
                    placeholder="Damaged, expired, exchanged..."
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
              </div>
              <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} dateLabel="Return Date" />
              <SeasonOverrideSelect value={seasonOverride} onChange={setSeasonOverride} />
              <div className="flex justify-end">
                <Button type="submit" disabled={saving}>
                  {saving ? 'Saving...' : 'Process Return & Restore Stock'}
                </Button>
              </div>
            </>
          )}
        </form>
      </Card>

      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <span className="font-display font-semibold text-sm">
            Recent Returns ({returns.length})
          </span>
          <ViewToggle value={viewMode} onChange={setViewMode} />
        </div>
        {loading ? (
          <LoadingState label="Loading returns..." />
        ) : returns.length === 0 ? (
          <EmptyState title="No returns recorded yet" />
        ) : viewMode === 'grid' ? (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {returns.slice(0, visibleCount).map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-200/80 dark:border-emerald-900/45 bg-white dark:bg-[#132019] p-4 flex flex-col justify-between gap-3 transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/45 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                      {r.product_name}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {fmtDate(r.return_date)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                    {r.customerName} · <span className="font-mono">{r.invoiceNo}</span>
                  </div>
                  {r.reason && (
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {r.reason}
                    </div>
                  )}
                </div>
                <div className="pt-2.5 border-t border-slate-100 dark:border-neutral-800 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      Qty: {r.qty} {r.unit}
                    </div>
                    <div className="font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
                      {formatRupees(r.amount)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 dark:text-red-400"
                    onClick={() => void handleDelete(r)}
                  >
                    Del
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Invoice</th>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-left px-4 py-3 font-medium">Product</th>
                  <th className="text-right px-4 py-3 font-medium">Qty</th>
                  <th className="text-right px-4 py-3 font-medium">Refund</th>
                  <th className="text-right px-4 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {returns.slice(0, visibleCount).map((r) => (
                  <tr
                    key={r.id}
                    className="hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60 transition-colors duration-150"
                  >
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {fmtDate(r.return_date)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{r.invoiceNo}</td>
                    <td className="px-4 py-3">{r.customerName}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{r.product_name}</div>
                      {r.reason && (
                        <div className="text-xs text-slate-500 dark:text-slate-400">{r.reason}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                      {r.qty} {r.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                      {formatRupees(r.amount)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600 dark:text-red-400"
                        onClick={() => void handleDelete(r)}
                      >
                        Del
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && returns.length > 0 && (
          <LoadMoreBar
            shown={visibleCount}
            total={returns.length}
            label="returns"
            onLoadMore={loadMore}
          />
        )}
      </Card>
    </div>
  );
}
