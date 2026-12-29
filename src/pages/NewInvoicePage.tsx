import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Printer, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { SeasonOverrideSelect } from '../components/ui/SeasonControls.tsx';
import { formatRupees, todayStr } from '../shared/formatters.ts';
import type { Customer, Invoice, ProductWithComputed } from '../shared/types.ts';
import {
  Button,
  Card,
  DateTimeFields,
  Input,
  Label,
  LoadingState,
  PageHeader,
  Select,
} from '../components/ui/Primitives.tsx';
import { SearchSelect, type SearchSelectHandle, type SearchSelectOption } from '../components/ui/SearchSelect.tsx';
import { ProductFormModal } from '../components/ui/ProductFormModal.tsx';
import { CustomerFormModal } from './CustomersPage.tsx';

interface DraftLine {
  key: string;
  product_id: string | null;
  product_name: string;
  dual: boolean;
  base_unit: string | null;
  pack_unit: string | null;
  pack_size: number | null;
  price_base: number;
  price_pack: number;
  unit: string;
  qty: number;
  price: number;
  stockLabel: string;
}

interface PreviewTotals {
  lineTotals: number[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  due: number;
}

export function NewInvoicePage() {
  const { toast } = useApp();
  const { ensureSeasonOrPrompt, pushUndo } = useSeason();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<ProductWithComputed[]>([]);
  const [loading, setLoading] = useState(true);

  const [customerId, setCustomerId] = useState('');
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerPrefill, setCustomerPrefill] = useState<{ name: string; phone: string }>({
    name: '',
    phone: '',
  });
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productPrefillName, setProductPrefillName] = useState('');
  const [productPickerVal, setProductPickerVal] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('');
  const [seasonOverride, setSeasonOverride] = useState<string | null | undefined>(undefined);
  const [notes, setNotes] = useState('');
  const [discount, setDiscount] = useState('0');
  const [paidNow, setPaidNow] = useState('0');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [preview, setPreview] = useState<PreviewTotals>({
    lineTotals: [],
    subtotal: 0,
    discount: 0,
    total: 0,
    paid: 0,
    due: 0,
  });
  const [saving, setSaving] = useState(false);

  const customerWrapRef = useRef<HTMLDivElement>(null);
  const productWrapRef = useRef<HTMLDivElement>(null);
  const customerRef = useRef<SearchSelectHandle>(null);
  const productRef = useRef<SearchSelectHandle>(null);
  const discountRef = useRef<HTMLInputElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLInputElement>(null);
  const unitRefs = useRef<Map<string, HTMLSelectElement>>(new Map());
  const qtyRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const priceRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const pendingFocusKeyRef = useRef<string | null>(null);
  const didInitialFocusRef = useRef(false);
  const saveFnRef = useRef<(autoPrint: boolean) => void>(() => {});
  const markFullPaidRef = useRef<() => void>(() => {});

  const loadLookups = useCallback(async () => {
    setLoading(true);
    try {
      const [custRes, prodRes] = await Promise.all([
        api.get<{ customers: Customer[] }>('/api/customers'),
        api.get<{ products: ProductWithComputed[] }>('/api/products'),
      ]);
      setCustomers(custRes.customers);
      setProducts(prodRes.products);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading customers or products', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadLookups();
  }, [loadLookups]);

  // Auto-focus Customer picker once loaded so billing starts immediately on the keyboard
  useEffect(() => {
    if (!loading && !didInitialFocusRef.current) {
      didInitialFocusRef.current = true;
      requestAnimationFrame(() => customerRef.current?.open());
    }
  }, [loading]);

  // Jump focus to newly added row's Unit (if dual) or Qty input
  useEffect(() => {
    const key = pendingFocusKeyRef.current;
    if (!key) return;
    const line = lines.find((l) => l.key === key);
    if (!line) return;
    pendingFocusKeyRef.current = null;
    requestAnimationFrame(() => {
      if (line.dual && line.base_unit && line.pack_unit) {
        unitRefs.current.get(key)?.focus();
      } else {
        const qtyEl = qtyRefs.current.get(key);
        qtyEl?.focus();
        qtyEl?.select();
      }
    });
  }, [lines]);

  // Fast billing F-keys & Ctrl+Enter shortcuts
  useEffect(() => {
    if (loading) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;

      if (e.key === 'F2') {
        e.preventDefault();
        productRef.current?.open();
      } else if (e.key === 'F4') {
        e.preventDefault();
        customerRef.current?.open();
      } else if (e.key === 'F6') {
        e.preventDefault();
        discountRef.current?.focus();
        discountRef.current?.select();
      } else if (e.key === 'F7') {
        e.preventDefault();
        paidRef.current?.focus();
        paidRef.current?.select();
      } else if (e.key === 'F8') {
        e.preventDefault();
        markFullPaidRef.current();
      } else if (e.key === 'F9' || ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'Enter')) {
        e.preventDefault();
        saveFnRef.current(false);
      } else if (e.key === 'F10' || ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'Enter')) {
        e.preventDefault();
        saveFnRef.current(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loading]);

  // Context-aware Alt+C inside New Invoice (works while typing inside Customer/Product search boxes)
  useEffect(() => {
    if (loading) return;
    const openCustomerQuickAdd = (rawQuery = '') => {
      const q = rawQuery.trim();
      const looksLikePhone = Boolean(q) && /^[\d+\-\s()]{5,}$/.test(q);
      setCustomerPrefill({
        name: looksLikePhone ? '' : q,
        phone: looksLikePhone ? q : '',
      });
      setCustomerModalOpen(true);
    };
    const openProductQuickAdd = (rawQuery = '') => {
      setProductPrefillName(rawQuery.trim());
      setProductModalOpen(true);
    };

    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      const activeEl = document.activeElement;
      if (customerWrapRef.current?.contains(activeEl)) {
        openCustomerQuickAdd(customerRef.current?.getQuery() || '');
        return;
      }
      if (productWrapRef.current?.contains(activeEl)) {
        openProductQuickAdd(productRef.current?.getQuery() || '');
        return;
      }
      // Smart-pick when neither search box is focused:
      // no customer selected -> Quick Add Customer, else Quick Add Product
      if (!customerId) {
        openCustomerQuickAdd('');
      } else {
        openProductQuickAdd('');
      }
    };

    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, [loading, customerId]);

  // All invoice math is calculated on the backend via /api/invoices/preview
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await api.post<PreviewTotals>('/api/invoices/preview', {
          lines: lines.map((l) => ({
            qty: Number(l.qty) || 0,
            price: Number(l.price) || 0,
          })),
          discount: Number(discount) || 0,
          paid: Number(paidNow) || 0,
        });
        if (!controller.signal.aborted) setPreview(res);
      } catch {
        // ignore transient preview failures
      }
    }, 80);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [lines, discount, paidNow]);

  const customerOptions: SearchSelectOption[] = useMemo(
    () =>
      customers.map((c) => ({
        id: c.id,
        label: c.name,
        sublabel: c.phone || c.address || undefined,
        searchText: `${c.name} ${c.phone || ''} ${c.address || ''}`,
        metaPrimary: Number(c.due) > 0 ? `Due ${formatRupees(c.due)}` : 'Cleared',
        metaPrimaryDanger: Number(c.due) > 0,
      })),
    [customers]
  );

  const productOptions: SearchSelectOption[] = useMemo(
    () =>
      products.map((p) => ({
        id: p.id,
        label: p.name,
        sublabel: p.category || undefined,
        searchText: `${p.name} ${p.category || ''}`,
        metaPrimary: p.display.priceText,
        metaSecondary: `Stock: ${p.display.stockLabel}`,
        metaPrimaryDanger: p.status === 'OUT',
      })),
    [products]
  );

  function addProduct(opt: SearchSelectOption | null) {
    if (!opt) {
      setProductPickerVal('');
      return;
    }
    const p = products.find((x) => x.id === opt.id);
    if (!p) return;
    if (Number(p.stock) <= 0) {
      toast(`${p.name} is out of stock`, 'error');
      setProductPickerVal('');
      return;
    }
    const defaultUnit = p.dual
      ? p.primary_unit === 'pack_unit'
        ? p.pack_unit || 'bag'
        : p.base_unit || 'kg'
      : p.unit || 'kg';
    const defaultPrice = p.dual
      ? defaultUnit === p.pack_unit
        ? Number(p.price_pack || 0)
        : Number(p.price_base || 0)
      : Number(p.price || 0);

    const newKey = `${p.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    pendingFocusKeyRef.current = newKey;
    setLines((prev) => [
      ...prev,
      {
        key: newKey,
        product_id: p.id,
        product_name: p.name,
        dual: p.dual,
        base_unit: p.base_unit,
        pack_unit: p.pack_unit,
        pack_size: p.pack_size,
        price_base: Number(p.price_base || 0),
        price_pack: Number(p.price_pack || 0),
        unit: defaultUnit,
        qty: 1,
        price: defaultPrice,
        stockLabel: p.display.stockLabel,
      },
    ]);
    setProductPickerVal('');
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLine(key: string, refocusProduct = false) {
    setLines((prev) => prev.filter((l) => l.key !== key));
    if (refocusProduct) {
      requestAnimationFrame(() => productRef.current?.open());
    }
  }

  async function saveInvoice(e?: React.FormEvent, autoPrint = false) {
    e?.preventDefault();
    if (saving) return;
    if (lines.length === 0) {
      toast('Add at least one item to the invoice', 'error');
      return;
    }
    const guard = await ensureSeasonOrPrompt('invoice', seasonOverride);
    if (!guard.proceed) return;

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        customer_id: customerId || null,
        invoice_date: date,
        tx_time: time,
        notes: notes.trim(),
        discount: Number(discount) || 0,
        paid: Number(paidNow) || 0,
        lines: lines.map((l) => ({
          product_id: l.product_id,
          product_name: l.product_name,
          dual: l.dual,
          base_unit: l.base_unit,
          pack_unit: l.pack_unit,
          pack_size: l.pack_size,
          price_base: l.price_base,
          price_pack: l.price_pack,
          unit: l.unit,
          qty: Number(l.qty),
          price: Number(l.price),
        })),
      };
      if (guard.seasonId !== undefined) payload.season_id = guard.seasonId;
      else if (seasonOverride !== undefined) payload.season_id = seasonOverride;

      const res = await api.post<{ invoice: Invoice }>('/api/invoices', payload);
      pushUndo({
        label: `Invoice ${res.invoice.invoice_no}`,
        undo: async () => {
          await api.del(`/api/invoices/${res.invoice.id}`);
          if (window.location.hash.startsWith(`#/invoice/${res.invoice.id}`)) {
            window.location.hash = '#/invoices';
          }
        },
      });
      toast(`Invoice ${res.invoice.invoice_no} saved`, 'success');
      window.location.hash = autoPrint
        ? `#/invoice/${res.invoice.id}?print=1`
        : `#/invoice/${res.invoice.id}`;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed saving invoice', 'error');
    } finally {
      setSaving(false);
    }
  }

  saveFnRef.current = (autoPrint: boolean) => {
    void saveInvoice(undefined, autoPrint);
  };
  markFullPaidRef.current = () => {
    setPaidNow(String(preview.total));
    toast(`Full paid set: ${formatRupees(preview.total)}`, 'info');
  };

  if (loading) return <LoadingState label="Preparing invoice builder..." />;

  return (
    <>
      <form onSubmit={(e) => void saveInvoice(e, false)} className="flex flex-col gap-4">
      <PageHeader
        title="New Invoice"
        subtitle="Totals and stock checks are computed on the server"
        actions={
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
        }
      />

      <Card className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div ref={customerWrapRef}>
          <Label>
            Customer (leave empty for Walk-in){' '}
            <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-neutral-800 text-slate-500 dark:text-neutral-400 border border-slate-200 dark:border-neutral-700">
              F4
            </kbd>
            <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
              Alt+C Add
            </kbd>
          </Label>
          <SearchSelect
            ref={customerRef}
            items={customerOptions}
            value={customerId}
            placeholder="Search customer by name or phone..."
            allowAddLabel="Add new customer"
            onSelect={(opt) => setCustomerId(opt?.id || '')}
            onPicked={() => requestAnimationFrame(() => productRef.current?.open())}
            onEnterSkip={() => productRef.current?.open()}
            onAdd={() => {
              const q = (customerRef.current?.getQuery() || '').trim();
              const looksLikePhone = Boolean(q) && /^[\d+\-\s()]{5,}$/.test(q);
              setCustomerPrefill({
                name: looksLikePhone ? '' : q,
                phone: looksLikePhone ? q : '',
              });
              setCustomerModalOpen(true);
            }}
          />
        </div>
        <DateTimeFields date={date} time={time} onDateChange={setDate} onTimeChange={setTime} />
        <SeasonOverrideSelect
          value={seasonOverride}
          onChange={setSeasonOverride}
          className="lg:col-span-2"
        />
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="flex-1" ref={productWrapRef}>
            <Label>
              Add product{' '}
              <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-neutral-800 text-slate-500 dark:text-neutral-400 border border-slate-200 dark:border-neutral-700">
                F2
              </kbd>
              <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                Alt+C Add
              </kbd>
              <span className="ml-2 text-[11px] font-normal text-slate-400 dark:text-neutral-500 hidden sm:inline">
                Enter: Product → Qty → Price → next Product
              </span>
            </Label>
            <SearchSelect
              ref={productRef}
              items={productOptions}
              value={productPickerVal}
              placeholder="Search product to add..."
              allowAddLabel="Add new product"
              clearOnSelect
              onSelect={addProduct}
              onAdd={() => {
                setProductPrefillName((productRef.current?.getQuery() || '').trim());
                setProductModalOpen(true);
              }}
              onEnterSkip={() => {
                if (lines.length > 0) {
                  paidRef.current?.focus();
                  paidRef.current?.select();
                }
              }}
            />
          </div>
        </div>

        {lines.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
            No items added yet. Search a product above to begin.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <table className="w-full text-sm min-w-[600px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-y border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-left px-3 py-2.5 font-medium">Product</th>
                  <th className="text-left px-3 py-2.5 font-medium w-32">Unit</th>
                  <th className="text-right px-3 py-2.5 font-medium w-28">Qty</th>
                  <th className="text-right px-3 py-2.5 font-medium w-32">Rate (₹)</th>
                  <th className="text-right px-3 py-2.5 font-medium w-32">Total</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {lines.map((line, idx) => (
                  <tr key={line.key}>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {line.product_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Stock: {line.stockLabel}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {line.dual && line.base_unit && line.pack_unit ? (
                        <Select
                          ref={(el) => {
                            if (el) unitRefs.current.set(line.key, el);
                            else unitRefs.current.delete(line.key);
                          }}
                          value={line.unit}
                          onChange={(e) => {
                            const nextUnit = e.target.value;
                            const nextPrice =
                              nextUnit === line.pack_unit ? line.price_pack : line.price_base;
                            updateLine(line.key, { unit: nextUnit, price: nextPrice });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const qtyEl = qtyRefs.current.get(line.key);
                              qtyEl?.focus();
                              qtyEl?.select();
                            } else if (e.altKey && e.key === 'Backspace') {
                              e.preventDefault();
                              removeLine(line.key, true);
                            }
                          }}
                        >
                          <option value={line.base_unit}>{line.base_unit}</option>
                          <option value={line.pack_unit}>{line.pack_unit}</option>
                        </Select>
                      ) : (
                        <span className="text-xs text-slate-600 dark:text-slate-300">
                          {line.unit}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Input
                        ref={(el) => {
                          if (el) qtyRefs.current.set(line.key, el);
                          else qtyRefs.current.delete(line.key);
                        }}
                        type="number"
                        step="any"
                        min="0.0001"
                        required
                        className="text-right font-mono tabular-nums"
                        value={line.qty}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => updateLine(line.key, { qty: Number(e.target.value) })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const priceEl = priceRefs.current.get(line.key);
                            priceEl?.focus();
                            priceEl?.select();
                          } else if (e.altKey && e.key === 'Backspace') {
                            e.preventDefault();
                            removeLine(line.key, true);
                          }
                        }}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <Input
                        ref={(el) => {
                          if (el) priceRefs.current.set(line.key, el);
                          else priceRefs.current.delete(line.key);
                        }}
                        type="number"
                        step="any"
                        min="0"
                        required
                        className="text-right font-mono tabular-nums"
                        value={line.price}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => updateLine(line.key, { price: Number(e.target.value) })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            productRef.current?.open();
                          } else if (e.altKey && e.key === 'Backspace') {
                            e.preventDefault();
                            removeLine(line.key, true);
                          }
                        }}
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatRupees(preview.lineTotals[idx] ?? 0)}
                    </td>
                    <td className="px-2 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => removeLine(line.key)}
                        aria-label="Remove item"
                        title="Remove item (Alt+Backspace)"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="flex flex-col gap-3">
          <div>
            <Label>Notes (optional)</Label>
            <Input
              ref={notesRef}
              placeholder="Delivery note, payment remark..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  discountRef.current?.focus();
                  discountRef.current?.select();
                }
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>
                Discount (₹){' '}
                <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-neutral-800 text-slate-500 dark:text-neutral-400 border border-slate-200 dark:border-neutral-700">
                  F6
                </kbd>
              </Label>
              <Input
                ref={discountRef}
                type="number"
                step="0.01"
                min="0"
                className="font-mono tabular-nums"
                value={discount}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setDiscount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    paidRef.current?.focus();
                    paidRef.current?.select();
                  }
                }}
              />
            </div>
            <div>
              <Label>
                Paid Now (₹){' '}
                <kbd className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-neutral-800 text-slate-500 dark:text-neutral-400 border border-slate-200 dark:border-neutral-700">
                  F7
                </kbd>
              </Label>
              <Input
                ref={paidRef}
                type="number"
                step="0.01"
                min="0"
                className="font-mono tabular-nums"
                value={paidNow}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setPaidNow(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    paidRef.current?.blur();
                  }
                }}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPaidNow(String(preview.total))}
            >
              Mark Full Paid <span className="text-[10px] font-mono opacity-70 ml-1">F8</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPaidNow('0')}>
              Full Due
            </Button>
          </div>
        </Card>

        <Card className="flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatRupees(preview.subtotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Discount</span>
              <span className="font-mono tabular-nums">-{formatRupees(preview.discount)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-bold text-slate-900 dark:text-slate-100">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatRupees(preview.total)}</span>
            </div>
            <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
              <span>Paid</span>
              <span className="font-mono tabular-nums">{formatRupees(preview.paid)}</span>
            </div>
            <div className="flex justify-between font-semibold text-red-600 dark:text-red-400">
              <span>Balance Due</span>
              <span className="font-mono tabular-nums">{formatRupees(preview.due)}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <Button type="submit" disabled={saving || lines.length === 0} className="flex-1">
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Invoice'}
              <span className="text-[10px] font-mono opacity-75 ml-1">F9</span>
            </Button>
            <Button
              variant="secondary"
              disabled={saving || lines.length === 0}
              onClick={(e) => void saveInvoice(e, true)}
              className="flex-1"
            >
              <Printer className="w-4 h-4" />
              Save & Print
              <span className="text-[10px] font-mono opacity-70 ml-1">F10</span>
            </Button>
          </div>
        </Card>
      </div>
      </form>

      <CustomerFormModal
        open={customerModalOpen}
        initialName={customerPrefill.name}
        initialPhone={customerPrefill.phone}
        onClose={() => setCustomerModalOpen(false)}
        onSaved={(c) => {
          setCustomers((prev) => [c, ...prev]);
          setCustomerId(c.id);
          requestAnimationFrame(() => productRef.current?.open());
        }}
      />

      <ProductFormModal
        open={productModalOpen}
        initialName={productPrefillName}
        onClose={() => setProductModalOpen(false)}
        onSaved={(savedProd) => {
          setProducts((prev) => {
            const exists = prev.some((x) => x.id === savedProd.id);
            return exists
              ? prev.map((x) => (x.id === savedProd.id ? savedProd : x))
              : [savedProd, ...prev];
          });
          const key = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const unit = savedProd.dual
            ? savedProd.primary_unit === 'pack_unit'
              ? savedProd.pack_unit || savedProd.base_unit || 'bag'
              : savedProd.base_unit || 'kg'
            : savedProd.unit || 'piece';
          const price = savedProd.dual
            ? unit === savedProd.pack_unit
              ? Number(savedProd.price_pack || 0)
              : Number(savedProd.price_base || 0)
            : Number(savedProd.price || 0);
          pendingFocusKeyRef.current = key;
          setLines((prev) => [
            ...prev,
            {
              key,
              product_id: savedProd.id,
              product_name: savedProd.name,
              dual: Boolean(savedProd.dual),
              base_unit: savedProd.base_unit,
              pack_unit: savedProd.pack_unit,
              pack_size: savedProd.pack_size,
              price_base: Number(savedProd.price_base || 0),
              price_pack: Number(savedProd.price_pack || 0),
              unit,
              qty: 1,
              price,
              stockLabel: savedProd.display?.stockLabel || `${savedProd.stock}`,
            },
          ]);
          setProductPickerVal('');
        }}
      />
    </>
  );
}
