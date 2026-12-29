import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { SeasonOverrideSelect } from '../components/ui/SeasonControls.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { fmtDate, formatRupees, todayStr } from '../shared/formatters.ts';
import type { Expense } from '../shared/types.ts';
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
  useViewMode,
  ViewToggle,
} from '../components/ui/Primitives.tsx';

const EXPENSE_CATEGORIES = [
  'Rent',
  'Electricity',
  'Transport',
  'Staff Salary',
  'Maintenance',
  'Packaging',
  'Misc',
];

export function ExpensesPage() {
  const { settings, toast, confirmAction } = useApp();
  const { selectedSeason, seasonVersion, ensureSeasonOrPrompt, pushUndo } = useSeason();
  const today = todayStr();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useViewMode('expenses', 'list');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [category, setCategory] = useState('Rent');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [seasonOverride, setSeasonOverride] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{
        expenses: Expense[];
        total: number;
      }>(`/api/expenses?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&season=${encodeURIComponent(selectedSeason)}`);
      setExpenses(res.expenses);
      setTotal(res.total);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading expenses', 'error');
    } finally {
      setLoading(false);
    }
  }, [from, to, selectedSeason, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  function openNew() {
    setEditing(null);
    setCategory('Rent');
    setAmount('');
    setNotes('');
    setDate(todayStr());
    setTime('');
    setSeasonOverride(undefined);
    setModalOpen(true);
  }

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      openNew();
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  });

  function openEdit(ex: Expense) {
    setEditing(ex);
    setCategory(ex.category);
    setAmount(String(ex.amount));
    setNotes(ex.notes || '');
    setDate(ex.expense_date);
    setTime(ex.tx_time || '');
    setSeasonOverride(ex.season_id ?? undefined);
    setModalOpen(true);
  }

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

      if (editing) {
        const prev = editing;
        await api.put(`/api/expenses/${editing.id}`, payload);
        pushUndo({
          label: `Edit expense "${prev.category}"`,
          undo: async () => {
            await api.put(`/api/expenses/${prev.id}`, {
              category: prev.category,
              amount: prev.amount,
              notes: prev.notes || '',
              expense_date: prev.expense_date,
              tx_time: prev.tx_time || '',
              ...(prev.season_id !== undefined ? { season_id: prev.season_id } : {}),
            });
          },
        });
        toast('Expense updated', 'success');
      } else {
        const created = await api.post<Expense>('/api/expenses', payload);
        pushUndo({
          label: `Expense "${created.category}" (${formatRupees(created.amount)})`,
          undo: async () => {
            await api.del(`/api/expenses/${created.id}`);
          },
        });
        toast('Expense added', 'success');
      }
      setModalOpen(false);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(ex: Expense) {
    const ok = await confirmAction({
      title: 'Delete expense',
      message: `Delete ${ex.category} (${formatRupees(ex.amount)})?`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/expenses/${ex.id}`);
      pushUndo({
        label: `Delete expense "${ex.category}"`,
        undo: async () => {
          await api.post('/api/expenses', {
            category: ex.category,
            amount: ex.amount,
            notes: ex.notes || '',
            expense_date: ex.expense_date,
            tx_time: ex.tx_time || '',
            ...(ex.season_id !== undefined ? { season_id: ex.season_id } : {}),
          });
        },
      });
      toast('Expense deleted', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const kpis: [string, string | number][] = [
    ['Period', `${fmtDate(from)} - ${fmtDate(to)}`],
    ['Entries', expenses.length],
    ['Total Expenses', formatRupees(total)],
  ];
  const tables = [
    {
      head: ['Date', 'Category', 'Notes', 'Amount'],
      rows: expenses.map((e) => [fmtDate(e.expense_date), e.category, e.notes || '-', formatRupees(e.amount)]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Expenses"
        subtitle={`${fmtDate(from)} to ${fmtDate(to)}`}
        actions={
          <>
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <Button size="sm" onClick={openNew}>
              <Plus className="w-3.5 h-3.5" />
              Add Expense
            </Button>
            <ReportActions
              onPrint={() => printReport(settings, 'Expenses Report', kpis, tables)}
              onPdf={() => downloadPdfReport(settings, 'Expenses Report', kpis, tables)}
            />
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label>From</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label>To</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </Card>
        <KpiCard
          label="Total Expenses"
          value={formatRupees(total)}
          sub={`${expenses.length} ${expenses.length === 1 ? 'entry' : 'entries'} in range`}
          darkValueClass="dark:text-red-400"
        />
      </div>

      {loading ? (
        <Card className="p-0 overflow-hidden">
          <LoadingState label="Loading expenses..." />
        </Card>
      ) : expenses.length === 0 ? (
        <Card>
          <EmptyState
            title="No expenses in this date range"
            action={
              <Button size="sm" onClick={openNew}>
                + Add Expense
              </Button>
            }
          />
        </Card>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {expenses.map((ex) => (
            <Card
              key={ex.id}
              className="flex flex-col justify-between gap-3 transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/40 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {ex.category}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {fmtDate(ex.expense_date)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                  {ex.notes || 'No notes'}
                </p>
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="font-mono tabular-nums font-bold text-red-600 dark:text-red-400">
                  {formatRupees(ex.amount)}
                </span>
                <div className="inline-flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(ex)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 dark:text-red-400"
                    onClick={() => void handleDelete(ex)}
                  >
                    Del
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Category</th>
                  <th className="text-left px-4 py-3 font-medium">Notes</th>
                  <th className="text-right px-4 py-3 font-medium">Amount</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {expenses.map((ex) => (
                  <tr
                    key={ex.id}
                    className="hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60 transition-colors duration-150"
                  >
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {fmtDate(ex.expense_date)}
                    </td>
                    <td className="px-4 py-3 font-medium">{ex.category}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">{ex.notes || '-'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-red-600 dark:text-red-400">
                      {formatRupees(ex.amount)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openEdit(ex)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 dark:text-red-400"
                          onClick={() => void handleDelete(ex)}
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
        </Card>
      )}

      <Modal open={modalOpen} title={editing ? 'Edit Expense' : 'Add Expense'} onClose={() => setModalOpen(false)} maxWidth="max-w-md">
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
            <Input type="number" step="0.01" min="0.01" required className="font-mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} dateLabel="Expense Date" />
          <SeasonOverrideSelect value={seasonOverride} onChange={setSeasonOverride} />
          <div>
            <Label>Notes</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save Expense'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
