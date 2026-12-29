import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { useListKeyboardNav } from '../lib/useListKeyboardNav.ts';
import { fmtDate, formatRupees, todayStr } from '../shared/formatters.ts';
import type { Customer } from '../shared/types.ts';
import {
  Button,
  Card,
  DateTimeFields,
  EmptyState,
  Input,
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

function getFarmerIdError(raw: string): string {
  const val = raw.trim();
  if (!val) return '';
  if (!/^\d+$/.test(val)) {
    return 'Farmer ID / Agristack ID must contain numbers only (11 digits).';
  }
  if (val.length < 11) {
    return `Farmer ID / Agristack ID must be exactly 11 digits (${val.length} entered — ${11 - val.length} more needed).`;
  }
  if (val.length > 11) {
    return `Farmer ID / Agristack ID must be exactly 11 digits (${val.length} entered — ${val.length - 11} extra).`;
  }
  return '';
}

export function CustomerFormModal({
  open,
  existing,
  initialName = '',
  initialPhone = '',
  onClose,
  onSaved,
}: {
  open: boolean;
  existing?: Customer | null;
  initialName?: string;
  initialPhone?: string;
  onClose: () => void;
  onSaved: (customer: Customer) => void;
}) {
  const { toast } = useApp();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [farmerId, setFarmerId] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(existing?.name ?? initialName);
      setPhone(existing?.phone ?? initialPhone);
      setAddress(existing?.address || '');
      setFarmerId(existing?.farmer_id || '');
      setDate(existing?.joined_date || todayStr());
      setTime(existing?.tx_time || '');
    }
  }, [open, existing, initialName, initialPhone]);

  const trimmedFarmerId = farmerId.trim();
  const farmerIdError = getFarmerIdError(farmerId);
  const farmerIdValid = trimmedFarmerId.length === 11 && !farmerIdError;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (farmerIdError) {
      toast(farmerIdError, 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        farmer_id: trimmedFarmerId,
        joined_date: date,
        tx_time: time,
      };
      const saved = existing
        ? await api.put<Customer>(`/api/customers/${existing.id}`, payload)
        : await api.post<Customer>('/api/customers', payload);
      toast(existing ? 'Customer updated' : 'Customer added', 'success');
      onSaved(saved);
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title={existing ? 'Edit customer' : 'New customer'} onClose={onClose} maxWidth="max-w-lg">
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
        <div>
          <Label>Name *</Label>
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label>Phone</Label>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <Label className="mb-0">Farmer ID / Agristack ID (11 digits, optional)</Label>
            {trimmedFarmerId.length > 0 && (
              <span
                className={`text-[11px] font-mono tabular-nums font-semibold ${
                  farmerIdError
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {trimmedFarmerId.length}/11
              </span>
            )}
          </div>
          <Input
            type="text"
            inputMode="numeric"
            placeholder="e.g. 12345678901"
            value={farmerId}
            onChange={(e) => setFarmerId(e.target.value)}
            aria-invalid={Boolean(farmerIdError)}
            className={
              farmerIdError
                ? '!border-red-500 focus:!border-red-500 focus:!ring-red-500/20 dark:!border-red-500'
                : farmerIdValid
                  ? '!border-emerald-600 focus:!border-emerald-600'
                  : ''
            }
          />
          {farmerIdError ? (
            <p role="alert" className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
              {farmerIdError}
            </p>
          ) : farmerIdValid ? (
            <p className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Valid 11-digit Farmer ID / Agristack ID
            </p>
          ) : null}
        </div>
        <div>
          <Label>Address</Label>
          <Input value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} dateLabel="Join Date" />
        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || Boolean(farmerIdError)}>
            {saving ? 'Saving...' : existing ? 'Update' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function CustomersPage() {
  const { settings, toast, confirmAction } = useApp();
  const cached = api.peek<{
    customers: Customer[];
    summary: { count: number; totalBought: number; totalPaid: number; totalDue: number };
  }>('/api/customers');
  const [customers, setCustomers] = useState<Customer[]>(() => cached?.customers || []);
  const [summary, setSummary] = useState(
    () => cached?.summary || { count: 0, totalBought: 0, totalPaid: 0, totalDue: 0 }
  );
  const [loading, setLoading] = useState(() => !cached);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const [filter, setFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [viewMode, setViewMode] = useViewMode('customers', 'list');
  const { visibleCount, loadMore } = useVisibleCount(`${search}|${sortBy}|${filter}`);

  const load = useCallback(async () => {
    if (!api.peek('/api/customers')) setLoading(true);
    try {
      const res = await api.get<{
        customers: Customer[];
        summary: { count: number; totalBought: number; totalPaid: number; totalDue: number };
      }>('/api/customers');
      setCustomers(res.customers);
      setSummary(res.summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading customers', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      setEditing(null);
      setModalOpen(true);
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, []);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const list = customers.filter((c) => {
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !(c.phone || '').includes(q) &&
        !(c.farmer_id || '').toLowerCase().includes(q)
      )
        return false;
      if (filter === 'due' && !(Number(c.due) > 0)) return false;
      if (filter === 'nodue' && Number(c.due) > 0) return false;
      return true;
    });
    if (sortBy === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortBy === 'name-desc') list.sort((a, b) => b.name.localeCompare(a.name));
    else if (sortBy === 'due-desc') list.sort((a, b) => Number(b.due) - Number(a.due));
    else if (sortBy === 'due') list.sort((a, b) => Number(a.due) - Number(b.due));
    else if (sortBy === 'rating-desc') list.sort((a, b) => Number(b.rating) - Number(a.rating));
    return list;
  }, [customers, search, sortBy, filter]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const openCustomer = useCallback((c: Customer) => {
    window.location.hash = `#/customer/${c.id}`;
  }, []);
  const { rowProps, isRowActive } = useListKeyboardNav({
    items: visibleItems,
    onOpen: openCustomer,
    resetKey: `${search}|${sortBy}|${filter}`,
    disabled: loading || modalOpen,
    rowIdPrefix: 'cust-row',
  });

  async function handleDelete(c: Customer) {
    const ok = await confirmAction({
      title: 'Confirm delete',
      message: `Delete "${c.name}"?`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/customers/${c.id}`);
      toast('Customer deleted', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const kpis: [string, string | number][] = [
    ['Total Customers', summary.count],
    ['Total Bought', formatRupees(summary.totalBought)],
    ['Total Paid', formatRupees(summary.totalPaid)],
    ['Total Due', formatRupees(summary.totalDue)],
  ];
  const tables = [
    {
      head: ['Name', 'Phone', 'Farmer ID', 'Address', 'Joined', 'Rating', 'Bought', 'Paid', 'Due'],
      rows: customers.map((c) => [
        c.name,
        c.phone || '-',
        c.farmer_id || '-',
        c.address || '-',
        fmtDate(c.joined_date),
        c.rating,
        formatRupees(c.total_bought),
        formatRupees(c.total_paid),
        formatRupees(c.due),
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Customers"
        subtitle={`${filtered.length} of ${customers.length} customers`}
        actions={
          <>
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Customer
            </Button>
            <ReportActions
              onPrint={() => printReport(settings, 'All Customers', kpis, tables)}
              onPdf={() => downloadPdfReport(settings, 'All Customers', kpis, tables)}
            />
          </>
        }
      />

      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-1">
          <Label>Search</Label>
          <Input
            data-kb-list-search="true"
            placeholder="Name, phone, or Farmer ID... (press /)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <Label>Sort</Label>
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="name">Name (A-Z)</option>
            <option value="name-desc">Name (Z-A)</option>
            <option value="due-desc">Due (high first)</option>
            <option value="due">Due (low first)</option>
            <option value="rating-desc">Rating (high first)</option>
          </Select>
        </div>
        <div>
          <Label>Status</Label>
          <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All</option>
            <option value="due">Only with due</option>
            <option value="nodue">Only cleared</option>
          </Select>
        </div>
      </Card>

      {loading ? (
        <Card className="p-0 overflow-hidden">
          <LoadingState label="Loading customers..." />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No customers match"
            description="Try adjusting your search or add a new customer."
            action={
              <Button
                size="sm"
                onClick={() => {
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                + Add Customer
              </Button>
            }
          />
        </Card>
      ) : viewMode === 'grid' ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {visibleItems.map((c, idx) => (
            <Card
              key={c.id}
              {...rowProps(idx)}
              onClick={() => openCustomer(c)}
              className={`flex flex-col justify-between gap-3 cursor-pointer transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/40 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5 ${
                isRowActive(idx) ? 'ring-2 ring-emerald-500/70 border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/40' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-sm text-emerald-700 dark:text-emerald-400 truncate">
                    {c.name}
                  </h3>
                  <span className="font-mono tabular-nums text-xs font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                    ★ {c.rating}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  {c.phone || 'No phone'}
                </p>
                {c.farmer_id && (
                  <p className="text-[11px] font-mono tabular-nums text-emerald-700/90 dark:text-emerald-400/90 mt-0.5">
                    ID: {c.farmer_id}
                  </p>
                )}
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Joined {fmtDate(c.joined_date)}
                </p>
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Due</span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      Number(c.due) > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatRupees(c.due)}
                  </span>
                </div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    onClick={() => {
                      setEditing(c);
                      setModalOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 dark:text-red-400"
                    onClick={() => void handleDelete(c)}
                  >
                    Del
                  </Button>
                </div>
              </div>
            </Card>
            ))}
          </div>
          <Card className="p-0 overflow-hidden">
            <LoadMoreBar
              shown={visibleCount}
              total={filtered.length}
              label="customers"
              onLoadMore={loadMore}
            />
          </Card>
        </div>
      ) : (
        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-3 font-medium">Name</th>
                  <th className="text-left px-4 py-3 font-medium">Phone</th>
                  <th className="text-left px-4 py-3 font-medium">Joined</th>
                  <th className="text-right px-4 py-3 font-medium">Rating</th>
                  <th className="text-right px-4 py-3 font-medium">Due</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {visibleItems.map((c, idx) => (
                  <tr
                    key={c.id}
                    {...rowProps(idx)}
                    onClick={() => openCustomer(c)}
                    className={`transition-colors duration-150 cursor-pointer ${
                      isRowActive(idx)
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/50'
                        : 'hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <td className="px-4 py-3 font-medium">
                      <a
                        href={`#/customer/${c.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        {c.name}
                      </a>
                      {c.farmer_id && (
                        <div className="text-[11px] font-mono font-normal tabular-nums text-slate-500 dark:text-neutral-400 mt-0.5">
                          ID: {c.farmer_id}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 text-xs" onClick={(e) => e.stopPropagation()}>
                      {c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '-'}
                    </td>
                    <td className="px-4 py-3 text-slate-500 dark:text-slate-400 text-xs tabular-nums">
                      {fmtDate(c.joined_date)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      {c.rating}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                        Number(c.due) > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {formatRupees(c.due)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditing(c);
                            setModalOpen(true);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 dark:text-red-400"
                          onClick={() => void handleDelete(c)}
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
          <LoadMoreBar
            shown={visibleCount}
            total={filtered.length}
            label="customers"
            onLoadMore={loadMore}
          />
        </Card>
      )}

      <CustomerFormModal
        open={modalOpen}
        existing={editing}
        onClose={() => setModalOpen(false)}
        onSaved={() => void load()}
      />
    </div>
  );
}
