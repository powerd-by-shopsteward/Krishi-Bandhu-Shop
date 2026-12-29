import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Edit3, PackagePlus, Plus, Trash2, Wallet } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { BASE_UNITS, PACK_UNITS, PRODUCT_CATEGORIES } from '../shared/constants.ts';
import { fmtDate, formatNum, formatRupees, todayStr } from '../shared/formatters.ts';
import { SEASON_ALL, computeSupplierSeasonTotals, filterBySeason } from '../shared/seasons.ts';
import { SeasonOverrideSelect } from '../components/ui/SeasonControls.tsx';
import type {
  PaymentMode,
  ProductWithComputed,
  Supplier,
  SupplierBillMode,
  SupplierInvoice,
  SupplierPayment,
  SupplierTotals,
} from '../shared/types.ts';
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
import { SupplierFormModal } from './SuppliersPage.tsx';

interface DraftNewProduct {
  name: string;
  category: string;
  dual: boolean;
  unit: string;
  price: string;
  base_unit: string;
  pack_unit: string;
  pack_size: string;
  price_base: string;
  price_pack: string;
  low_stock_alert: string;
  primary_unit: 'base_unit' | 'pack_unit';
}

interface DraftBillLine {
  localId: string;
  isNew: boolean;
  product_id: string;
  unit: string;
  qty: string;
  rate: string;
  update_product_cost: boolean;
  new_product: DraftNewProduct;
}

function makeEmptyNewProduct(): DraftNewProduct {
  return {
    name: '',
    category: 'Fertilizer',
    dual: false,
    unit: 'kg',
    price: '0',
    base_unit: 'kg',
    pack_unit: 'bag',
    pack_size: '50',
    price_base: '0',
    price_pack: '0',
    low_stock_alert: '5',
    primary_unit: 'base_unit',
  };
}

function makeDraftLine(products: ProductWithComputed[]): DraftBillLine {
  const first = products[0];
  return {
    localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    isNew: !first,
    product_id: first ? first.id : '',
    unit: first ? (first.dual ? first.pack_unit || first.base_unit || '' : first.unit || '') : 'bag',
    qty: '1',
    rate: first ? String(first.dual ? (Number(first.cost || 0) * Number(first.pack_size || 1)).toFixed(2) : Number(first.cost || 0)) : '0',
    update_product_cost: true,
    new_product: makeEmptyNewProduct(),
  };
}

export function SupplierProfilePage({
  supplierId,
  autoNewBill = false,
}: {
  supplierId: string;
  autoNewBill?: boolean;
}) {
  const { settings, toast, confirmAction } = useApp();
  const { seasons, selectedSeason, selectedSeasonLabel, seasonsConfigured, seasonVersion, ensureSeasonOrPrompt, pushUndo } = useSeason();
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [totals, setTotals] = useState<SupplierTotals | null>(null);
  const [bills, setBills] = useState<SupplierInvoice[]>([]);
  const [payments, setPayments] = useState<SupplierPayment[]>([]);
  const [products, setProducts] = useState<ProductWithComputed[]>([]);
  const [loading, setLoading] = useState(true);

  const [editOpen, setEditOpen] = useState(false);
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<SupplierInvoice | null>(null);
  const [payModalOpen, setPayModalOpen] = useState(false);

  // Bill form
  const [bMode, setBMode] = useState<SupplierBillMode>('itemized');
  const [bNo, setBNo] = useState('');
  const [bDate, setBDate] = useState(todayStr());
  const [bTime, setBTime] = useState('');
  const [bSub, setBSub] = useState('0');
  const [bDisc, setBDisc] = useState('0');
  const [bPaid, setBPaid] = useState('0');
  const [bNotes, setBNotes] = useState('');
  const [bLines, setBLines] = useState<DraftBillLine[]>([]);
  const [bSeasonOverride, setBSeasonOverride] = useState<string | null | undefined>(undefined);

  // Payment form
  const [pAmt, setPAmt] = useState('');
  const [pMode, setPMode] = useState<PaymentMode>('cash');
  const [pDate, setPDate] = useState(todayStr());
  const [pTime, setPTime] = useState('');
  const [pNotes, setPNotes] = useState('');
  const [pSeasonOverride, setPSeasonOverride] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const allSingleUnits = useMemo(() => [...new Set([...BASE_UNITS, ...PACK_UNITS])], []);

  const loadProducts = useCallback(async () => {
    try {
      const res = await api.get<{ products: ProductWithComputed[] }>('/api/products');
      setProducts(res.products || []);
      return res.products || [];
    } catch {
      return [];
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{
        supplier: Supplier;
        totals: SupplierTotals;
        bills: SupplierInvoice[];
        payments: SupplierPayment[];
      }>(`/api/suppliers/${supplierId}`);
      setSupplier(res.supplier);
      setTotals(res.totals);
      setBills(res.bills);
      setPayments(res.payments);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Supplier not found', 'error');
      setSupplier(null);
    } finally {
      setLoading(false);
    }
  }, [supplierId, toast]);

  useEffect(() => {
    void load();
    void loadProducts();
  }, [load, loadProducts, seasonVersion]);

  function openNewBill() {
    setEditingBill(null);
    setBMode('itemized');
    setBNo('');
    setBDate(todayStr());
    setBTime('');
    setBSub('0');
    setBDisc('0');
    setBPaid('0');
    setBNotes('');
    setBSeasonOverride(undefined);
    setBLines([makeDraftLine(products)]);
    setBillModalOpen(true);
    void loadProducts();
  }

  useEffect(() => {
    if (!autoNewBill || loading || !supplier) return;
    openNewBill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNewBill, loading, supplier?.id]);

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      if (!supplier) return;
      openNewBill();
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  });

  function openEditBill(b: SupplierInvoice) {
    setEditingBill(b);
    const hasItems = Boolean(b.items && b.items.length > 0);
    setBMode(b.bill_mode === 'itemized' || hasItems ? 'itemized' : 'amount');
    setBNo(b.bill_no);
    setBDate(b.bill_date);
    setBTime(b.tx_time || '');
    setBSub(String(b.subtotal));
    setBDisc(String(b.discount));
    setBPaid(String(b.paid));
    setBNotes(b.notes || '');
    setBSeasonOverride(b.season_id ?? undefined);
    if (hasItems && b.items) {
      setBLines(
        b.items.map((it) => ({
          localId: it.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          isNew: false,
          product_id: it.product_id || '',
          unit: it.unit || '',
          qty: String(it.qty || 1),
          rate: String(it.rate || 0),
          update_product_cost: it.update_product_cost !== false,
          new_product: makeEmptyNewProduct(),
        }))
      );
    } else {
      setBLines([makeDraftLine(products)]);
    }
    setBillModalOpen(true);
    void loadProducts();
  }

  function updateLine(localId: string, patch: Partial<DraftBillLine>) {
    setBLines((prev) => prev.map((l) => (l.localId === localId ? { ...l, ...patch } : l)));
  }

  function updateNewProd(localId: string, patch: Partial<DraftNewProduct>) {
    setBLines((prev) =>
      prev.map((l) =>
        l.localId === localId ? { ...l, new_product: { ...l.new_product, ...patch } } : l
      )
    );
  }

  async function syncInlineSell(localId: string, source: 'pack' | 'base', np: DraftNewProduct) {
    try {
      const res = await api.post<{ costBase: number; costPack: number }>(
        '/api/products/calc-dual-cost',
        source === 'pack'
          ? { pack_size: Number(np.pack_size) || 1, cost_pack: Number(np.price_pack) || 0 }
          : { pack_size: Number(np.pack_size) || 1, cost_base: Number(np.price_base) || 0 }
      );
      if (source === 'pack') updateNewProd(localId, { price_base: String(res.costBase) });
      else updateNewProd(localId, { price_pack: String(res.costPack) });
    } catch {
      // ignore partial input
    }
  }

  const linePreview = useMemo(() => {
    const prodMap = new Map(products.map((p) => [p.id, p]));
    return bLines.map((line) => {
      const qty = Math.max(0, Number(line.qty || 0));
      const rate = Math.max(0, Number(line.rate || 0));
      const lineTotal = Math.round((qty * rate + Number.EPSILON) * 100) / 100;
      if (line.isNew) {
        const np = line.new_product;
        const size = np.dual ? Math.max(0.0001, Number(np.pack_size || 1)) : 1;
        const isPack = np.dual && line.unit === np.pack_unit;
        const baseQty = isPack ? qty * size : qty;
        const costPerBase = isPack ? rate / size : rate;
        const baseUnit = np.dual ? np.base_unit : np.unit;
        return { lineTotal, baseQty, costPerBase, baseUnit, dual: np.dual };
      }
      const p = prodMap.get(line.product_id);
      if (!p) return { lineTotal, baseQty: qty, costPerBase: rate, baseUnit: line.unit, dual: false };
      const size = p.dual ? Math.max(0.0001, Number(p.pack_size || 1)) : 1;
      const isPack = p.dual && line.unit === p.pack_unit;
      const baseQty = isPack ? qty * size : qty;
      const costPerBase = isPack ? rate / size : rate;
      const baseUnit = p.dual ? p.base_unit || '' : p.unit || '';
      return { lineTotal, baseQty, costPerBase, baseUnit, dual: p.dual };
    });
  }, [bLines, products]);

  const previewSubtotal =
    bMode === 'itemized'
      ? linePreview.reduce((s, r) => s + r.lineTotal, 0)
      : Math.max(0, Number(bSub || 0));
  const previewDiscount = Math.max(0, Number(bDisc || 0));
  const previewTotal = Math.max(0, previewSubtotal - previewDiscount);
  const previewPaid = Math.max(0, Number(bPaid || 0));
  const previewDue = previewTotal - previewPaid;

  async function saveBill(e: React.FormEvent) {
    e.preventDefault();
    const guard = await ensureSeasonOrPrompt('purchase bill', bSeasonOverride);
    if (!guard.proceed) return;
    const seasonExtra =
      guard.seasonId !== undefined
        ? { season_id: guard.seasonId }
        : bSeasonOverride !== undefined
          ? { season_id: bSeasonOverride }
          : {};
    setSaving(true);
    try {
      const payload =
        bMode === 'amount'
          ? {
              supplier_id: supplierId,
              bill_no: bNo.trim(),
              bill_date: bDate,
              tx_time: bTime,
              bill_mode: 'amount' as const,
              subtotal: Number(bSub) || 0,
              discount: Number(bDisc) || 0,
              paid: Number(bPaid) || 0,
              notes: bNotes.trim(),
              items: [],
              ...seasonExtra,
            }
          : {
              supplier_id: supplierId,
              bill_no: bNo.trim(),
              bill_date: bDate,
              tx_time: bTime,
              bill_mode: 'itemized' as const,
              subtotal: 0,
              discount: Number(bDisc) || 0,
              paid: Number(bPaid) || 0,
              notes: bNotes.trim(),
              ...seasonExtra,
              items: bLines.map((l) => {
                if (l.isNew) {
                  const np = l.new_product;
                  const unit = np.dual ? l.unit || np.pack_unit : np.unit;
                  const isPack = np.dual && unit === np.pack_unit;
                  const size = np.dual ? Number(np.pack_size) || 1 : 1;
                  const rateNum = Number(l.rate) || 0;
                  return {
                    product_id: null,
                    product_name: np.name.trim(),
                    dual: np.dual,
                    unit,
                    qty: Number(l.qty) || 0,
                    rate: rateNum,
                    update_product_cost: l.update_product_cost,
                    new_product: np.dual
                      ? {
                          name: np.name.trim(),
                          category: np.category,
                          dual: true,
                          base_unit: np.base_unit,
                          pack_unit: np.pack_unit,
                          pack_size: size,
                          price_base: Number(np.price_base) || 0,
                          price_pack: Number(np.price_pack) || 0,
                          cost: isPack ? rateNum / size : rateNum,
                          cost_pack: isPack ? rateNum : rateNum * size,
                          stock: 0,
                          low_stock_alert: Number(np.low_stock_alert) || 5,
                          primary_unit: np.primary_unit,
                        }
                      : {
                          name: np.name.trim(),
                          category: np.category,
                          dual: false,
                          unit: np.unit,
                          price: Number(np.price) || 0,
                          cost: rateNum,
                          stock: 0,
                          low_stock_alert: Number(np.low_stock_alert) || 5,
                        },
                  };
                }
                return {
                  product_id: l.product_id || null,
                  unit: l.unit,
                  qty: Number(l.qty) || 0,
                  rate: Number(l.rate) || 0,
                  update_product_cost: l.update_product_cost,
                };
              }),
            };

      if (editingBill) {
        await api.put(`/api/purchases/${editingBill.id}`, payload);
        toast(
          bMode === 'itemized'
            ? 'Purchase bill & inventory updated'
            : 'Purchase bill updated',
          'success'
        );
      } else {
        const created = await api.post<SupplierInvoice>('/api/purchases', payload);
        pushUndo({
          label: `Purchase bill "${created.bill_no}"`,
          undo: async () => {
            await api.del(`/api/purchases/${created.id}`);
          },
        });
        toast(
          bMode === 'itemized'
            ? 'Purchase bill saved & stock added to inventory'
            : 'Purchase bill added',
          'success'
        );
      }
      setBillModalOpen(false);
      await Promise.all([load(), loadProducts()]);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function deleteBill(b: SupplierInvoice) {
    const ok = await confirmAction({
      title: 'Delete purchase bill',
      message:
        b.bill_mode === 'itemized' && (b.item_count || 0) > 0
          ? `Delete bill "${b.bill_no}" and remove its added stock from inventory?`
          : `Delete bill "${b.bill_no}"?`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/purchases/${b.id}`);
      toast('Bill deleted', 'success');
      await Promise.all([load(), loadProducts()]);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  async function savePayment(e: React.FormEvent) {
    e.preventDefault();
    const guard = await ensureSeasonOrPrompt('supplier payment', pSeasonOverride);
    if (!guard.proceed) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        supplier_id: supplierId,
        amount: Number(pAmt),
        mode: pMode,
        notes: pNotes.trim(),
        payment_date: pDate,
        tx_time: pTime,
      };
      if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
      else if (pSeasonOverride !== undefined) payload.season_id = pSeasonOverride;

      await api.post('/api/supplier-payments', payload);
      toast('Payment recorded', 'success');
      setPayModalOpen(false);
      setPAmt('');
      setPNotes('');
      setPSeasonOverride(undefined);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Payment failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function deleteSupplier() {
    if (!supplier) return;
    const first = await confirmAction({
      title: 'Delete supplier (1 of 2)',
      message: `Are you sure you want to delete "${supplier.name}" and all related bills and payments?`,
      confirmLabel: 'Continue',
      destructive: true,
    });
    if (!first) return;
    const second = await confirmAction({
      title: 'Final confirmation (2 of 2)',
      message: `This cannot be undone. Permanently delete supplier "${supplier.name}" now?`,
      confirmLabel: 'Yes, Delete Permanently',
      destructive: true,
    });
    if (!second) return;
    try {
      await api.del(`/api/suppliers/${supplier.id}`);
      toast('Supplier deleted', 'success');
      window.location.hash = '#/suppliers';
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  if (loading) return <LoadingState label="Loading supplier profile..." />;
  if (!supplier || !totals) {
    return (
      <Card>
        <EmptyState
          title="Supplier not found"
          action={
            <Button size="sm" onClick={() => (window.location.hash = '#/suppliers')}>
              Back to Suppliers
            </Button>
          }
        />
      </Card>
    );
  }

  const showSeasonSplit = seasonsConfigured && selectedSeason !== SEASON_ALL;
  const seasonTotals = showSeasonSplit
    ? computeSupplierSeasonTotals(bills, payments, selectedSeason)
    : null;
  const displayedBills = showSeasonSplit ? filterBySeason(bills, selectedSeason) : bills;
  const displayedPayments = showSeasonSplit ? filterBySeason(payments, selectedSeason) : payments;
  const supplierSeasonDueDetails: Record<string, string> = {};
  if (seasonsConfigured) {
    for (const s of seasons) {
      const tot = computeSupplierSeasonTotals(bills, payments, s.id);
      supplierSeasonDueDetails[s.id] = `Due ${formatRupees(tot.due)}`;
    }
    const untaggedTot = computeSupplierSeasonTotals(bills, payments, 'untagged');
    if (untaggedTot.billCount > 0 || untaggedTot.due > 0) {
      supplierSeasonDueDetails['untagged'] = `Due ${formatRupees(untaggedTot.due)}`;
    }
  }

  const kpis: [string, string | number][] = [
    ['Total Purchase', formatRupees(totals.total_purchase)],
    ['Total Paid', formatRupees(totals.total_paid)],
    ['Overall Due', formatRupees(totals.total_due)],
    ['Opening Balance', formatRupees(totals.opening)],
  ];
  const tables = [
    {
      title: 'Purchase Bills',
      head: ['Bill #', 'Date', 'Mode', 'Total', 'Paid', 'Notes'],
      rows: bills.map((b) => [
        b.bill_no,
        fmtDate(b.bill_date),
        b.bill_mode === 'itemized' ? `Itemized (${b.item_count || 0})` : 'Amount only',
        formatRupees(b.total),
        formatRupees(b.paid),
        b.notes || '-',
      ]),
    },
    {
      title: 'Payments',
      head: ['Date', 'Mode', 'Amount', 'Notes'],
      rows: payments.map((p) => [
        fmtDate(p.payment_date),
        p.mode.toUpperCase(),
        formatRupees(p.amount),
        p.notes || '-',
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={supplier.name}
        subtitle={[supplier.shop_name, supplier.category, supplier.phone].filter(Boolean).join(' · ')}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => (window.location.hash = '#/suppliers')}>
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </Button>
            <Button size="sm" onClick={openNewBill}>
              <Plus className="w-3.5 h-3.5" />
              Add Bill
            </Button>
            <Button
              variant="gold"
              size="sm"
              onClick={() => {
                setPSeasonOverride(
                  seasonsConfigured && selectedSeason !== SEASON_ALL && selectedSeason !== 'untagged'
                    ? selectedSeason
                    : undefined
                );
                setPayModalOpen(true);
              }}
            >
              <Wallet className="w-3.5 h-3.5" />
              Pay Supplier
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
              <Edit3 className="w-3.5 h-3.5" />
              Edit
            </Button>
            <ReportActions
              onPrint={() => printReport(settings, `Supplier - ${supplier.name}`, kpis, tables)}
              onPdf={() => downloadPdfReport(settings, `Supplier - ${supplier.name}`, kpis, tables)}
            />
            <Button variant="danger" size="sm" onClick={() => void deleteSupplier()}>
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="Total Purchase"
          value={formatRupees(totals.total_purchase)}
          sub={showSeasonSplit && seasonTotals ? `${selectedSeasonLabel}: ${formatRupees(seasonTotals.purchased)}` : 'all time'}
          darkValueClass="dark:text-amber-400"
        />
        <KpiCard
          label="Total Paid"
          value={formatRupees(totals.total_paid)}
          sub={showSeasonSplit && seasonTotals ? `${selectedSeasonLabel}: ${formatRupees(seasonTotals.paid)}` : 'all time'}
          darkValueClass="dark:text-emerald-400"
        />
        <KpiCard
          label="Overall Due"
          value={formatRupees(totals.total_due)}
          sub="Carried forward · real khata"
          darkValueClass="dark:text-red-400"
        />
        {showSeasonSplit && seasonTotals ? (
          <KpiCard
            label={`${selectedSeasonLabel} Net`}
            value={formatRupees(seasonTotals.due)}
            sub="Season bills minus payments"
            darkValueClass="dark:text-sky-400"
          />
        ) : (
          <KpiCard
            label="Opening Balance"
            value={formatRupees(totals.opening)}
          />
        )}
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 font-display font-semibold text-sm">
          Purchase Bills {showSeasonSplit ? `· ${selectedSeasonLabel} ` : ''}({displayedBills.length})
        </div>
        {displayedBills.length === 0 ? (
          <EmptyState title={showSeasonSplit ? 'No purchase bills in this season' : 'No purchase bills yet'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-2.5 font-medium">Bill #</th>
                  <th className="text-left px-4 py-2.5 font-medium">Date</th>
                  <th className="text-right px-4 py-2.5 font-medium">Total</th>
                  <th className="text-right px-4 py-2.5 font-medium">Paid</th>
                  <th className="text-left px-4 py-2.5 font-medium">Notes</th>
                  <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {displayedBills.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-mono text-xs sm:text-sm font-medium">{b.bill_no}</div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">
                        {b.bill_mode === 'itemized'
                          ? `Itemized · ${b.item_count || b.items?.length || 0} items`
                          : 'Amount only'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {fmtDate(b.bill_date)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatRupees(b.total)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRupees(b.paid)}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                      <div>{b.notes || '-'}</div>
                      {b.items && b.items.length > 0 && (
                        <div className="text-[11px] text-emerald-700/85 dark:text-emerald-400/85 mt-0.5 truncate max-w-xs">
                          {b.items.map((it) => `${it.product_name} (${formatNum(it.qty)} ${it.unit})`).join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openEditBill(b)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 dark:text-red-400"
                          onClick={() => void deleteBill(b)}
                        >
                          Del
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 font-display font-semibold text-sm">
          Extra Payments {showSeasonSplit ? `· ${selectedSeasonLabel} ` : ''}({displayedPayments.length})
        </div>
        {displayedPayments.length === 0 ? (
          <EmptyState title={showSeasonSplit ? 'No extra payments in this season' : 'No extra supplier payments recorded'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-2.5 font-medium">Date</th>
                  <th className="text-left px-4 py-2.5 font-medium">Mode</th>
                  <th className="text-right px-4 py-2.5 font-medium">Amount</th>
                  <th className="text-left px-4 py-2.5 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {displayedPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {fmtDate(p.payment_date)}
                    </td>
                    <td className="px-4 py-2.5 text-xs uppercase">{p.mode}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatRupees(p.amount)}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">{p.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Add / Edit Purchase Bill Modal */}
      <Modal
        open={billModalOpen}
        title={editingBill ? 'Edit Purchase Bill' : 'Add Purchase Bill'}
        onClose={() => setBillModalOpen(false)}
        maxWidth={bMode === 'itemized' ? 'max-w-4xl' : 'max-w-lg'}
      >
        <form onSubmit={(e) => void saveBill(e)} className="flex flex-col gap-4">
          {/* Mode Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-1.5 rounded-xl bg-[#eff5ec] dark:bg-neutral-900 border border-emerald-950/8 dark:border-neutral-800">
            <div className="grid grid-cols-2 gap-1 flex-1">
              <button
                type="button"
                onClick={() => setBMode('itemized')}
                className={`px-3 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  bMode === 'itemized'
                    ? 'bg-emerald-800 text-white shadow-sm'
                    : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                Itemized (Add products to stock)
              </button>
              <button
                type="button"
                onClick={() => setBMode('amount')}
                className={`px-3 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  bMode === 'amount'
                    ? 'bg-emerald-800 text-white shadow-sm'
                    : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                Amount only (Quick bill)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label>Bill Number *</Label>
              <Input required value={bNo} onChange={(e) => setBNo(e.target.value)} placeholder="e.g. SUP-104" />
            </div>
            <DateTimeFields
              date={bDate}
              time={bTime}
              onDateChange={setBDate}
              onTimeChange={setBTime}
              dateLabel="Bill Date"
            />
          </div>

          {bMode === 'amount' ? (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>Subtotal (₹)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  className="font-mono"
                  value={bSub}
                  onChange={(e) => setBSub(e.target.value)}
                />
              </div>
              <div>
                <Label>Discount (₹)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  className="font-mono"
                  value={bDisc}
                  onChange={(e) => setBDisc(e.target.value)}
                />
              </div>
              <div>
                <Label>Paid (₹)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  className="font-mono"
                  value={bPaid}
                  onChange={(e) => setBPaid(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-neutral-200">
                  Products on this bill ({bLines.length})
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setBLines((prev) => [...prev, makeDraftLine(products)])}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add item
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setBLines((prev) => [
                        ...prev,
                        { ...makeDraftLine(products), isNew: true, product_id: '' },
                      ])
                    }
                  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    New product
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 max-h-[42vh] overflow-y-auto pr-1">
                {bLines.map((line, idx) => {
                  const prod = products.find((p) => p.id === line.product_id);
                  const preview = linePreview[idx];
                  const np = line.new_product;
                  const unitChoices = line.isNew
                    ? np.dual
                      ? [np.pack_unit, np.base_unit]
                      : [np.unit]
                    : prod?.dual
                      ? [prod.pack_unit || 'pack', prod.base_unit || 'unit']
                      : [prod?.unit || line.unit || 'unit'];

                  return (
                    <div
                      key={line.localId}
                      className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-900/60 p-3 flex flex-col gap-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-neutral-400">
                            Item #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(line.localId, {
                                isNew: !line.isNew,
                                product_id: !line.isNew ? '' : products[0]?.id || '',
                              })
                            }
                            className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {line.isNew ? 'Pick existing product' : '+ Create brand-new product'}
                          </button>
                        </div>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-neutral-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={line.update_product_cost}
                              onChange={(e) =>
                                updateLine(line.localId, { update_product_cost: e.target.checked })
                              }
                              className="accent-emerald-700 rounded"
                            />
                            Update saved cost
                          </label>
                          {bLines.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setBLines((prev) => prev.filter((x) => x.localId !== line.localId))
                              }
                              className="text-red-500 hover:text-red-700 cursor-pointer"
                              aria-label="Remove item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {line.isNew ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2.5 rounded-lg bg-white dark:bg-[#0f1813] border border-emerald-200/80 dark:border-emerald-900/45">
                          <div className="sm:col-span-2">
                            <Label>New product name *</Label>
                            <Input
                              required
                              placeholder="e.g. Syngenta Amistar Top"
                              value={np.name}
                              onChange={(e) => updateNewProd(line.localId, { name: e.target.value })}
                            />
                          </div>
                          <div>
                            <Label>Category</Label>
                            <Select
                              value={np.category}
                              onChange={(e) => updateNewProd(line.localId, { category: e.target.value })}
                            >
                              {PRODUCT_CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div>
                            <Label>Unit mode</Label>
                            <Select
                              value={np.dual ? 'yes' : 'no'}
                              onChange={(e) => {
                                const dual = e.target.value === 'yes';
                                updateNewProd(line.localId, { dual });
                                updateLine(line.localId, {
                                  unit: dual ? np.pack_unit : np.unit,
                                });
                              }}
                            >
                              <option value="no">Single unit</option>
                              <option value="yes">Dual (loose + pack)</option>
                            </Select>
                          </div>
                          {!np.dual ? (
                            <>
                              <div>
                                <Label>Unit</Label>
                                <Select
                                  value={np.unit}
                                  onChange={(e) => {
                                    updateNewProd(line.localId, { unit: e.target.value });
                                    updateLine(line.localId, { unit: e.target.value });
                                  }}
                                >
                                  {allSingleUnits.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <div>
                                <Label>Sell price / {np.unit} (₹)</Label>
                                <Input
                                  type="number"
                                  step="any"
                                  value={np.price}
                                  onChange={(e) => updateNewProd(line.localId, { price: e.target.value })}
                                />
                              </div>
                            </>
                          ) : (
                            <>
                              <div>
                                <Label>Base unit</Label>
                                <Select
                                  value={np.base_unit}
                                  onChange={(e) => updateNewProd(line.localId, { base_unit: e.target.value })}
                                >
                                  {BASE_UNITS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <div>
                                <Label>Pack unit</Label>
                                <Select
                                  value={np.pack_unit}
                                  onChange={(e) => {
                                    updateNewProd(line.localId, { pack_unit: e.target.value });
                                    updateLine(line.localId, { unit: e.target.value });
                                  }}
                                >
                                  {PACK_UNITS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <div>
                                <Label>
                                  1 {np.pack_unit} = ? {np.base_unit}
                                </Label>
                                <Input
                                  type="number"
                                  step="any"
                                  value={np.pack_size}
                                  onChange={(e) => {
                                    const next = { ...np, pack_size: e.target.value };
                                    updateNewProd(line.localId, { pack_size: e.target.value });
                                    void syncInlineSell(line.localId, 'pack', next);
                                  }}
                                />
                              </div>
                              <div>
                                <Label>Sell / {np.base_unit} (4 dec)</Label>
                                <Input
                                  type="number"
                                  step="any"
                                  value={np.price_base}
                                  onChange={(e) => {
                                    const next = { ...np, price_base: e.target.value };
                                    updateNewProd(line.localId, { price_base: e.target.value });
                                    void syncInlineSell(line.localId, 'base', next);
                                  }}
                                />
                              </div>
                              <div>
                                <Label>Sell / {np.pack_unit} (₹)</Label>
                                <Input
                                  type="number"
                                  step="any"
                                  value={np.price_pack}
                                  onChange={(e) => {
                                    const next = { ...np, price_pack: e.target.value };
                                    updateNewProd(line.localId, { price_pack: e.target.value });
                                    void syncInlineSell(line.localId, 'pack', next);
                                  }}
                                />
                              </div>
                            </>
                          )}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                        {!line.isNew && (
                          <div className="col-span-2 sm:col-span-5">
                            <Label>Product *</Label>
                            <Select
                              required
                              value={line.product_id}
                              onChange={(e) => {
                                const picked = products.find((p) => p.id === e.target.value);
                                const defUnit = picked
                                  ? picked.dual
                                    ? picked.pack_unit || picked.base_unit || ''
                                    : picked.unit || ''
                                  : '';
                                const defRate = picked
                                  ? picked.dual
                                    ? (Number(picked.cost || 0) * Number(picked.pack_size || 1)).toFixed(2)
                                    : String(Number(picked.cost || 0))
                                  : '0';
                                updateLine(line.localId, {
                                  product_id: e.target.value,
                                  unit: defUnit,
                                  rate: defRate,
                                });
                              }}
                            >
                              <option value="">-- Select product --</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.display.stockLabel})
                                </option>
                              ))}
                            </Select>
                          </div>
                        )}
                        <div className={line.isNew ? 'col-span-1 sm:col-span-4' : 'col-span-1 sm:col-span-2'}>
                          <Label>Unit</Label>
                          <Select
                            value={line.unit}
                            onChange={(e) => {
                              const nextUnit = e.target.value;
                              if (!line.isNew && prod?.dual) {
                                const packSize = Number(prod.pack_size || 1);
                                const isPack = nextUnit === prod.pack_unit;
                                updateLine(line.localId, {
                                  unit: nextUnit,
                                  rate: String(
                                    isPack
                                      ? (Number(prod.cost || 0) * packSize).toFixed(2)
                                      : Number(prod.cost || 0)
                                  ),
                                });
                              } else {
                                updateLine(line.localId, { unit: nextUnit });
                              }
                            }}
                          >
                            {unitChoices.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className={line.isNew ? 'col-span-1 sm:col-span-4' : 'col-span-1 sm:col-span-2'}>
                          <Label>Qty *</Label>
                          <Input
                            type="number"
                            step="any"
                            min="0.0001"
                            required
                            className="font-mono"
                            value={line.qty}
                            onChange={(e) => updateLine(line.localId, { qty: e.target.value })}
                          />
                        </div>
                        <div className={line.isNew ? 'col-span-2 sm:col-span-4' : 'col-span-2 sm:col-span-3'}>
                          <Label>Buy Rate / {line.unit || 'unit'} (₹)</Label>
                          <Input
                            type="number"
                            step="any"
                            min="0"
                            required
                            className="font-mono"
                            value={line.rate}
                            onChange={(e) => updateLine(line.localId, { rate: e.target.value })}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-neutral-400">
                        <span>
                          Adds{' '}
                          <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                            +{formatNum(preview.baseQty)} {preview.baseUnit}
                          </strong>{' '}
                          to inventory (FIFO batch at{' '}
                          <strong className="font-mono">₹{preview.costPerBase.toFixed(4)}</strong>/{preview.baseUnit})
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-neutral-100">
                          Line total: {formatRupees(preview.lineTotal)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Totals strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-neutral-800">
                <div>
                  <Label>Discount (₹)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    className="font-mono"
                    value={bDisc}
                    onChange={(e) => setBDisc(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Paid (₹)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    className="font-mono"
                    value={bPaid}
                    onChange={(e) => setBPaid(e.target.value)}
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <div className="text-[11px] text-slate-500 dark:text-neutral-400">Bill Total</div>
                  <div className="font-mono text-lg font-bold text-slate-900 dark:text-neutral-100">
                    {formatRupees(previewTotal)}
                  </div>
                </div>
                <div className="flex flex-col justify-end">
                  <div className="text-[11px] text-slate-500 dark:text-neutral-400">Balance Due</div>
                  <div
                    className={`font-mono text-lg font-bold ${
                      previewDue > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatRupees(Math.max(0, previewDue))}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                Older batches always sell first (FIFO). Unchecking &ldquo;Update saved cost&rdquo; keeps the product&apos;s displayed cost unchanged while still recording this batch&apos;s exact cost in history.
              </p>
            </div>
          )}

          <SeasonOverrideSelect
            value={bSeasonOverride}
            onChange={setBSeasonOverride}
          />
          <div>
            <Label>Notes</Label>
            <Input value={bNotes} onChange={(e) => setBNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setBillModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : bMode === 'itemized' ? 'Save Bill & Add Stock' : 'Save Bill'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={payModalOpen} title="Pay Supplier" onClose={() => setPayModalOpen(false)} maxWidth="max-w-md">
        <form onSubmit={(e) => void savePayment(e)} className="flex flex-col gap-3.5">
          <div>
            <Label>Amount (₹) *</Label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              required
              className="font-mono"
              value={pAmt}
              onChange={(e) => setPAmt(e.target.value)}
            />
          </div>
          <div>
            <Label>Mode</Label>
            <Select value={pMode} onChange={(e) => setPMode(e.target.value as PaymentMode)}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank">Bank Transfer</option>
              <option value="cheque">Cheque</option>
            </Select>
          </div>
          <DateTimeFields date={pDate} time={pTime} onDateChange={setPDate} onTimeChange={setPTime} />
          <SeasonOverrideSelect
            label="Payment for Season"
            autoLabel="Auto (by payment date)"
            optionDetails={supplierSeasonDueDetails}
            helperText="Pick a previous season if paying last season's bill. Overall Due always updates."
            value={pSeasonOverride}
            onChange={setPSeasonOverride}
          />
          <div>
            <Label>Notes</Label>
            <Input value={pNotes} onChange={(e) => setPNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setPayModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Record Payment'}
            </Button>
          </div>
        </form>
      </Modal>

      <SupplierFormModal
        open={editOpen}
        existing={supplier}
        onClose={() => setEditOpen(false)}
        onSaved={() => void load()}
      />
    </div>
  );
}
