import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { useListKeyboardNav } from '../lib/useListKeyboardNav.ts';
import { SUPPLIER_CATEGORIES } from '../shared/constants.ts';
import { formatRupees, todayStr } from '../shared/formatters.ts';
import type { Supplier, SupplierWithTotals } from '../shared/types.ts';
import {
  Button,
  Card,
  DateTimeFields,
  EmptyState,
  Input,
  KpiCard,
  Label,
  LoadingState,
  LoadMoreBar,
  Modal,
  PageHeader,
  ReportActions,
  Select,
  useViewMode,
  useVisibleCount,
  ViewToggle,
} from '../components/ui/Primitives.tsx';

export function SupplierFormModal({
  open,
  existing,
  onClose,
  onSaved,
}: {
  open: boolean;
  existing?: Supplier | null;
  onClose: () => void;
  onSaved: (supplier: Supplier) => void;
}) {
  const { toast } = useApp();
  const [name, setName] = useState('');
  const [shopName, setShopName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [gst, setGst] = useState('');
  const [category, setCategory] = useState('Fertilizer');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(existing?.name || '');
      setShopName(existing?.shop_name || '');
      setPhone(existing?.phone || '');
      setEmail(existing?.email || '');
      setAddress(existing?.address || '');
      setGst(existing?.gst || '');
      setCategory(existing?.category || 'Fertilizer');
      setOpeningBalance(String(existing?.opening_balance ?? 0));
      setNotes(existing?.notes || '');
      setDate(existing?.joined_date || todayStr());
      setTime(existing?.tx_time || '');
    }
  }, [open, existing]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        shop_name: shopName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        gst: gst.trim(),
        category,
        opening_balance: Number(openingBalance) || 0,
        notes: notes.trim(),
        joined_date: date,
        tx_time: time,
      };
      const saved = existing
        ? await api.put<Supplier>(`/api/suppliers/${existing.id}`, payload)
        : await api.post<Supplier>('/api/suppliers', payload);
      toast(existing ? 'Supplier updated' : 'Supplier added', 'success');
      onSaved(saved);
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title={existing ? 'Edit supplier' : 'New supplier'} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <Label>Contact Name *</Label>
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label>Company / Shop Name</Label>
          <Input value={shopName} onChange={(e) => setShopName(e.target.value)} />
        </div>
        <div>
          <Label>Phone</Label>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <Label>Email</Label>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <Label>Category</Label>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {SUPPLIER_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Opening Balance (₹)</Label>
          <Input
            type="number"
            step="0.01"
            className="font-mono tabular-nums"
            value={openingBalance}
            onChange={(e) => setOpeningBalance(e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <Label>Address</Label>
          <Input value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div>
          <Label>GST Number</Label>
          <Input value={gst} onChange={(e) => setGst(e.target.value)} />
        </div>
        <div>
          <Label>Notes</Label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} dateLabel="Joined Date" />
        </div>
        <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving...' : existing ? 'Update' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function SuppliersPage() {
  const { settings, toast, confirmAction } = useApp();
  const cached = api.peek<{
    suppliers: SupplierWithTotals[];
    summary: { count: number; totalPurchase: number; totalPaid: number; totalDue: number };
  }>('/api/suppliers');
  const [suppliers, setSuppliers] = useState<SupplierWithTotals[]>(() => cached?.suppliers || []);
  const [summary, setSummary] = useState(
    () => cached?.summary || { count: 0, totalPurchase: 0, totalPaid: 0, totalDue: 0 }
  );
  const [loading, setLoading] = useState(() => !cached);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [viewMode, setViewMode] = useViewMode('suppliers', 'grid');
  const { visibleCount, loadMore } = useVisibleCount(search);

  const load = useCallback(async () => {
    if (!api.peek('/api/suppliers')) setLoading(true);
    try {
      const res = await api.get<{
        suppliers: SupplierWithTotals[];
        summary: { count: number; totalPurchase: number; totalPaid: number; totalDue: number };
      }>('/api/suppliers');
      setSuppliers(res.suppliers);
      setSummary(res.summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading suppliers', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function deleteSupplier(s: SupplierWithTotals) {
    const first = await confirmAction({
      title: 'Delete supplier (1 of 2)',
      message: `Are you sure you want to delete "${s.name}" and all related bills and payments?`,
      confirmLabel: 'Continue',
      destructive: true,
    });
    if (!first) return;
    const second = await confirmAction({
      title: 'Final confirmation (2 of 2)',
      message: `This cannot be undone. Permanently delete supplier "${s.name}" now?`,
      confirmLabel: 'Yes, Delete Permanently',
      destructive: true,
    });
    if (!second) return;
    try {
      await api.del(`/api/suppliers/${s.id}`);
      toast('Supplier deleted', 'success');
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.shop_name || '').toLowerCase().includes(q) ||
        (s.phone || '').includes(q) ||
        (s.category || '').toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const openSupplier = useCallback((s: SupplierWithTotals) => {
    window.location.hash = `#/supplier/${s.id}`;
  }, []);
  const { rowProps, isRowActive } = useListKeyboardNav({
    items: visibleItems,
    onOpen: openSupplier,
    resetKey: search,
    disabled: loading || modalOpen,
    rowIdPrefix: 'sup-row',
  });

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      setModalOpen(true);
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, []);

  const kpis: [string, string | number][] = [
    ['Suppliers', summary.count],
    ['Total Purchase', formatRupees(summary.totalPurchase)],
    ['Total Paid', formatRupees(summary.totalPaid)],
    ['Total Due', formatRupees(summary.totalDue)],
  ];
  const tables = [
    {
      head: ['Supplier', 'Shop', 'Phone', 'Category', 'Purchase', 'Paid', 'Due'],
      rows: filtered.map((s) => [
        s.name,
        s.shop_name || '-',
        s.phone || '-',
        s.category || '-',
        formatRupees(s.totals.total_purchase),
        formatRupees(s.totals.total_paid),
        formatRupees(s.totals.total_due),
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Suppliers"
        subtitle={`${filtered.length} of ${suppliers.length} suppliers`}
        actions={
          <>
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <Button size="sm" onClick={() => setModalOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              Add Supplier
            </Button>
            <ReportActions
              onPrint={() => printReport(settings, 'Suppliers Summary', kpis, tables)}
              onPdf={() => downloadPdfReport(settings, 'Suppliers Summary', kpis, tables)}
            />
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard label="Suppliers" value={summary.count} />
        <KpiCard
          label="Total Purchase"
          value={formatRupees(summary.totalPurchase)}
          darkValueClass="dark:text-amber-400"
        />
        <KpiCard
          label="Paid"
          value={formatRupees(summary.totalPaid)}
          darkValueClass="dark:text-emerald-400"
        />
        <KpiCard
          label="Supplier Due"
          value={formatRupees(summary.totalDue)}
          darkValueClass="dark:text-red-400"
        />
      </div>

      <Card>
        <Label>Search suppliers</Label>
        <Input
          data-kb-list-search="true"
          placeholder="Name, shop, phone, or category... (press /)"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Card>

      {loading ? (
        <LoadingState label="Loading suppliers..." />
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No suppliers found"
            description="Add your wholesale distributors to track bills and dues."
            action={
              <Button size="sm" onClick={() => setModalOpen(true)}>
                + Add Supplier
              </Button>
            }
          />
        </Card>
      ) : viewMode === 'list' ? (
        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-3 font-medium">Supplier</th>
                  <th className="text-left px-4 py-3 font-medium">Category</th>
                  <th className="text-left px-4 py-3 font-medium">Phone</th>
                  <th className="text-right px-4 py-3 font-medium">Purchase</th>
                  <th className="text-right px-4 py-3 font-medium">Paid</th>
                  <th className="text-right px-4 py-3 font-medium">Due</th>
                  <th className="text-right px-4 py-3 font-medium w-14"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {visibleItems.map((s, idx) => (
                  <tr
                    key={s.id}
                    {...rowProps(idx)}
                    onClick={() => openSupplier(s)}
                    className={`transition-colors duration-150 cursor-pointer ${
                      isRowActive(idx)
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/50'
                        : 'hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {s.name}
                      </div>
                      {s.shop_name && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.shop_name}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {s.category || 'Other'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {s.phone || '-'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                      {formatRupees(s.totals.total_purchase)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRupees(s.totals.total_paid)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
                        s.totals.total_due > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {formatRupees(s.totals.total_due)}
                    </td>
                    <td className="px-3 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="ghost"
                        size="sm"
                        title={`Delete ${s.name}`}
                        aria-label={`Delete ${s.name}`}
                        className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        onClick={() => void deleteSupplier(s)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMoreBar
            shown={visibleCount}
            total={filtered.length}
            label="suppliers"
            onLoadMore={loadMore}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleItems.map((s, idx) => (
            <Card
              key={s.id}
              {...rowProps(idx)}
              onClick={() => openSupplier(s)}
              className={`hover:border-emerald-600/50 dark:hover:border-emerald-500/50 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between gap-4 ${
                isRowActive(idx) ? 'ring-2 ring-emerald-500/70 border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/40' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100 truncate">
                      {s.name}
                    </h3>
                    {s.shop_name && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {s.shop_name}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {s.category || 'Other'}
                    </span>
                    <button
                      type="button"
                      title={`Delete ${s.name}`}
                      aria-label={`Delete ${s.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteSupplier(s);
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {s.phone && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">{s.phone}</p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Purchase</div>
                  <div className="font-mono tabular-nums font-semibold mt-0.5">
                    {formatRupees(s.totals.total_purchase)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Paid</div>
                  <div className="font-mono tabular-nums font-semibold mt-0.5 text-emerald-700 dark:text-emerald-400">
                    {formatRupees(s.totals.total_paid)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-slate-500 dark:text-slate-400">Due</div>
                  <div
                    className={`font-mono tabular-nums font-bold mt-0.5 ${
                      s.totals.total_due > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {formatRupees(s.totals.total_due)}
                  </div>
                </div>
              </div>
            </Card>
            ))}
          </div>
          <Card className="p-0 overflow-hidden">
            <LoadMoreBar
              shown={visibleCount}
              total={filtered.length}
              label="suppliers"
              onLoadMore={loadMore}
            />
          </Card>
        </div>
      )}

      <SupplierFormModal open={modalOpen} onClose={() => setModalOpen(false)} onSaved={() => void load()} />
    </div>
  );
}
