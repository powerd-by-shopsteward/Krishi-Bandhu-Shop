import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Package,
  PlusCircle,
  RotateCcw,
  ShoppingCart,
  Truck,
  UserPlus,
  Wallet,
  Receipt,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import { useApp } from '../../context/AppContext.tsx';
import { useSeason } from '../../context/SeasonContext.tsx';
import { formatRupees, todayStr } from '../../shared/formatters.ts';
import type {
  Customer,
  Expense,
  Payment,
  PaymentMode,
  Supplier,
  SupplierTotals,
} from '../../shared/types.ts';
import { CustomerFormModal } from '../../pages/CustomersPage.tsx';
import { SupplierFormModal } from '../../pages/SuppliersPage.tsx';
import { ProductFormModal } from './ProductFormModal.tsx';
import { SeasonOverrideSelect } from './SeasonControls.tsx';
import { SearchSelect, type SearchSelectHandle, type SearchSelectOption } from './SearchSelect.tsx';
import { Button, DateTimeFields, Input, Label, Modal, Select } from './Primitives.tsx';

type SupplierWithTotals = Supplier & Partial<SupplierTotals> & { totalDue?: number; due?: number };

const EXPENSE_CATEGORIES = [
  'Rent',
  'Electricity',
  'Transport',
  'Staff Salary',
  'Maintenance',
  'Packaging',
  'Misc',
];

type CreateActionId =
  | 'invoice'
  | 'customer'
  | 'product'
  | 'supplier'
  | 'purchase'
  | 'payment'
  | 'return'
  | 'expense';

interface CreateActionItem {
  id: CreateActionId;
  label: string;
  hint: string;
  icon: React.FC<{ className?: string }>;
}

const CREATE_ACTIONS: CreateActionItem[] = [
  { id: 'invoice', label: 'New Invoice', hint: 'Open fast billing screen', icon: FileText },
  { id: 'customer', label: 'New Customer', hint: 'Add farmer / customer profile', icon: UserPlus },
  { id: 'product', label: 'New Product', hint: 'Add item to shop catalog', icon: Package },
  { id: 'supplier', label: 'New Supplier', hint: 'Add distributor / vendor', icon: Truck },
  { id: 'purchase', label: 'New Purchase Bill', hint: 'Pick supplier to enter bill', icon: ShoppingCart },
  { id: 'payment', label: 'Record Payment', hint: 'Customer or supplier payment', icon: Wallet },
  { id: 'return', label: 'New Return', hint: 'Process invoice item return', icon: RotateCcw },
  { id: 'expense', label: 'New Expense', hint: 'Log rent, salary, or shop cost', icon: Receipt },
];

export function PurchaseSupplierPickerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useApp();
  const [suppliers, setSuppliers] = useState<SupplierWithTotals[]>([]);
  const [loading, setLoading] = useState(false);
  const pickerRef = useRef<SearchSelectHandle>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api
      .get<{ suppliers: SupplierWithTotals[] }>('/api/suppliers')
      .then((res) => setSuppliers(res.suppliers || []))
      .catch((err) => toast(err instanceof Error ? err.message : 'Could not load suppliers', 'error'))
      .finally(() => setLoading(false));
    const timer = window.setTimeout(() => pickerRef.current?.open(), 60);
    return () => window.clearTimeout(timer);
  }, [open, toast]);

  const options: SearchSelectOption[] = useMemo(
    () =>
      suppliers.map((s) => {
        const due = Number(s.due ?? s.totalDue ?? 0);
        return {
          id: s.id,
          label: s.name,
          sublabel: [s.shop_name, s.phone].filter(Boolean).join(' · '),
          searchText: `${s.name} ${s.shop_name || ''} ${s.phone || ''}`,
          metaPrimary: due > 0 ? `Due ${formatRupees(due)}` : undefined,
          metaPrimaryDanger: due > 0,
        };
      }),
    [suppliers]
  );

  return (
    <Modal open={open} title="New Purchase Bill — Pick Supplier" onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col gap-3 pb-24">
        <p className="text-xs text-slate-600 dark:text-neutral-400">
          Select the supplier to open their New Purchase Bill form directly.
        </p>
        <SearchSelect
          ref={pickerRef}
          items={options}
          value=""
          placeholder={loading ? 'Loading suppliers...' : 'Search supplier by name or phone...'}
          onSelect={(opt) => {
            if (!opt) return;
            onClose();
            window.location.hash = `#/supplier/${opt.id}?newBill=1`;
          }}
        />
      </div>
    </Modal>
  );
}

function QuickPaymentModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useApp();
  const { ensureSeasonOrPrompt, pushUndo } = useSeason();
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierWithTotals[]>([]);
  const [partyId, setPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [seasonOverride, setSeasonOverride] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const partyRef = useRef<SearchSelectHandle>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setKind('customer');
    setPartyId('');
    setAmount('');
    setMode('cash');
    setDate(todayStr());
    setTime('');
    setNotes('');
    setSeasonOverride(undefined);
    Promise.all([
      api.get<{ customers: Customer[] }>('/api/customers'),
      api.get<{ suppliers: SupplierWithTotals[] }>('/api/suppliers'),
    ])
      .then(([cRes, sRes]) => {
        setCustomers(cRes.customers || []);
        setSuppliers(sRes.suppliers || []);
      })
      .catch((err) => toast(err instanceof Error ? err.message : 'Failed loading accounts', 'error'));
    const timer = window.setTimeout(() => partyRef.current?.open(), 80);
    return () => window.clearTimeout(timer);
  }, [open, toast]);

  const options: SearchSelectOption[] = useMemo(() => {
    if (kind === 'customer') {
      return customers.map((c) => {
        const due = Number(c.due || 0);
        return {
          id: c.id,
          label: c.name,
          sublabel: [c.phone, c.address].filter(Boolean).join(' · '),
          searchText: `${c.name} ${c.phone || ''} ${c.address || ''}`,
          metaPrimary: due > 0 ? `Due ${formatRupees(due)}` : 'No due',
          metaPrimaryDanger: due > 0,
        };
      });
    }
    return suppliers.map((s) => {
      const due = Number(s.due ?? s.totalDue ?? 0);
      return {
        id: s.id,
        label: s.name,
        sublabel: [s.shop_name, s.phone].filter(Boolean).join(' · '),
        searchText: `${s.name} ${s.shop_name || ''} ${s.phone || ''}`,
        metaPrimary: due > 0 ? `Due ${formatRupees(due)}` : 'No due',
        metaPrimaryDanger: due > 0,
      };
    });
  }, [kind, customers, suppliers]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!partyId) {
      toast(`Please select a ${kind}`, 'error');
      partyRef.current?.open();
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      toast('Enter a valid amount', 'error');
      amountRef.current?.focus();
      return;
    }
    const guard = await ensureSeasonOrPrompt(
      kind === 'customer' ? 'payment' : 'supplier payment',
      seasonOverride
    );
    if (!guard.proceed) return;

    setSaving(true);
    try {
      if (kind === 'customer') {
        const cust = customers.find((c) => c.id === partyId);
        const payload: Record<string, unknown> = {
          customer_id: partyId,
          amount: amt,
          mode,
          payment_date: date,
          tx_time: time,
          notes: notes.trim(),
        };
        if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
        else if (seasonOverride !== undefined) payload.season_id = seasonOverride;

        const created = await api.post<Payment>('/api/payments', payload);
        pushUndo({
          label: `Payment ${formatRupees(created.amount)} (${cust?.name || 'Customer'})`,
          undo: async () => {
            await api.del(`/api/payments/${created.id}`);
          },
        });
        toast('Customer payment recorded', 'success');
      } else {
        const payload: Record<string, unknown> = {
          supplier_id: partyId,
          amount: amt,
          mode,
          payment_date: date,
          tx_time: time,
          notes: notes.trim(),
        };
        if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
        else if (seasonOverride !== undefined) payload.season_id = seasonOverride;

        await api.post('/api/supplier-payments', payload);
        toast('Supplier payment recorded', 'success');
      }
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save payment', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title="Record Payment" onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-3.5">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-neutral-800">
          {(['customer', 'supplier'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setKind(t);
                setPartyId('');
                requestAnimationFrame(() => partyRef.current?.open());
              }}
              className={`h-8 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
                kind === t
                  ? 'bg-white dark:bg-[#132019] text-emerald-700 dark:text-emerald-300 shadow-sm'
                  : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div>
          <Label>{kind === 'customer' ? 'Customer *' : 'Supplier *'}</Label>
          <SearchSelect
            ref={partyRef}
            items={options}
            value={partyId}
            placeholder={`Search ${kind}...`}
            onSelect={(opt) => setPartyId(opt?.id || '')}
            onPicked={() =>
              requestAnimationFrame(() => {
                amountRef.current?.focus();
                amountRef.current?.select();
              })
            }
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Amount (₹) *</Label>
            <Input
              ref={amountRef}
              type="number"
              step="any"
              min="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div>
            <Label>Mode</Label>
            <Select value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank">Bank</option>
            </Select>
          </div>
        </div>

        <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} />
        <SeasonOverrideSelect value={seasonOverride} onChange={setSeasonOverride} />

        <div>
          <Label>Notes (optional)</Label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional note" />
        </div>

        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Save Payment'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function QuickExpenseModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useApp();
  const { ensureSeasonOrPrompt, pushUndo } = useSeason();
  const [category, setCategory] = useState('Rent');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [seasonOverride, setSeasonOverride] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setCategory('Rent');
    setAmount('');
    setNotes('');
    setDate(todayStr());
    setTime('');
    setSeasonOverride(undefined);
    requestAnimationFrame(() => amountRef.current?.focus());
  }, [open]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const guard = await ensureSeasonOrPrompt('expense', seasonOverride);
    if (!guard.proceed) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        category,
        amount: Number(amount),
        notes: notes.trim(),
        expense_date: date,
        tx_time: time,
      };
      if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
      else if (seasonOverride !== undefined) payload.season_id = seasonOverride;

      const created = await api.post<Expense>('/api/expenses', payload);
      pushUndo({
        label: `Expense "${created.category}" (${formatRupees(created.amount)})`,
        undo: async () => {
          await api.del(`/api/expenses/${created.id}`);
        },
      });
      toast('Expense added', 'success');
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title="Add Expense" onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-3.5">
        <div>
          <Label>Category</Label>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Amount (₹) *</Label>
          <Input
            ref={amountRef}
            type="number"
            step="any"
            min="0.01"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} />
        <SeasonOverrideSelect value={seasonOverride} onChange={setSeasonOverride} />
        <div>
          <Label>Notes</Label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional details" />
        </div>
        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Save Expense'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function QuickCreateModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [subModal, setSubModal] = useState<
    null | 'customer' | 'product' | 'supplier' | 'purchase' | 'payment' | 'expense'
  >(null);

  useEffect(() => {
    if (open) setActiveIdx(0);
  }, [open]);

  function runAction(id: CreateActionId) {
    onClose();
    if (id === 'invoice') {
      window.location.hash = '#/invoice/new';
      return;
    }
    if (id === 'return') {
      window.location.hash = '#/returns?newReturn=1';
      return;
    }
    setSubModal(id);
  }

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (i + 1) % CREATE_ACTIONS.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => (i - 1 + CREATE_ACTIONS.length) % CREATE_ACTIONS.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = CREATE_ACTIONS[activeIdx];
        if (chosen) runAction(chosen.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Create New"
        maxWidth="max-w-md"
      >
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-neutral-400 px-1 pb-1">
            <span className="inline-flex items-center gap-1.5">
              <PlusCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Use ↑ / ↓ and Enter to pick
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 font-mono text-[10px]">
              Esc
            </kbd>
          </div>

          <ul className="flex flex-col gap-1" role="menu" aria-label="Create new item">
            {CREATE_ACTIONS.map((item, idx) => {
              const Icon = item.icon;
              const isActive = idx === activeIdx;
              return (
                <li key={item.id} role="none">
                  <button
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => runAction(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/35 text-emerald-950 dark:text-emerald-100'
                        : 'hover:bg-slate-50 dark:hover:bg-neutral-800/70 text-slate-800 dark:text-neutral-200'
                    }`}
                  >
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isActive
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 dark:bg-neutral-800 text-slate-600 dark:text-neutral-300'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold leading-tight">{item.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 truncate mt-0.5">
                        {item.hint}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </Modal>

      <CustomerFormModal
        open={subModal === 'customer'}
        onClose={() => setSubModal(null)}
        onSaved={(c) => {
          window.location.hash = `#/customer/${c.id}`;
        }}
      />

      <ProductFormModal
        open={subModal === 'product'}
        onClose={() => setSubModal(null)}
        onSaved={() => {}}
      />

      <SupplierFormModal
        open={subModal === 'supplier'}
        onClose={() => setSubModal(null)}
        onSaved={(s) => {
          window.location.hash = `#/supplier/${s.id}`;
        }}
      />

      <PurchaseSupplierPickerModal
        open={subModal === 'purchase'}
        onClose={() => setSubModal(null)}
      />

      <QuickPaymentModal
        open={subModal === 'payment'}
        onClose={() => setSubModal(null)}
      />

      <QuickExpenseModal
        open={subModal === 'expense'}
        onClose={() => setSubModal(null)}
      />
    </>
  );
}
