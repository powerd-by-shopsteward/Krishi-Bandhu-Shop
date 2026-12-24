import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  UsersRound,
  FileText,
  Boxes,
  Truck,
  IndianRupee,
  RotateCcw,
  Wallet,
  LayoutGrid,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import { fmtDate, formatRupees, todayStr } from '../../shared/formatters.ts';
import type {
  Customer,
  Expense,
  Invoice,
  ProductWithComputed,
  ReturnRecord,
  SupplierInvoice,
  SupplierWithTotals,
} from '../../shared/types.ts';

type SearchGroup =
  | 'Pages'
  | 'Customers'
  | 'Invoices'
  | 'Products'
  | 'Suppliers'
  | 'Purchases'
  | 'Returns'
  | 'Expenses';

interface SearchResultItem {
  id: string;
  group: SearchGroup;
  title: string;
  subtitle: string;
  meta?: string;
  metaTone?: 'default' | 'due' | 'ok';
  href: string;
}

interface SearchData {
  customers: Customer[];
  invoices: (Invoice & { customerName?: string; customerPhone?: string })[];
  products: ProductWithComputed[];
  suppliers: SupplierWithTotals[];
  purchases: (SupplierInvoice & { supplierName?: string })[];
  returns: (ReturnRecord & { invoiceNo?: string; customerName?: string })[];
  expenses: Expense[];
}

const QUICK_PAGES: SearchResultItem[] = [
  { id: 'pg-dash', group: 'Pages', title: 'Dashboard', subtitle: 'Overview & KPIs', href: '#/' },
  { id: 'pg-new-inv', group: 'Pages', title: 'New Invoice', subtitle: 'Create a bill (Ctrl+I)', href: '#/invoice/new' },
  { id: 'pg-cust', group: 'Pages', title: 'Customers', subtitle: 'Directory & dues', href: '#/customers' },
  { id: 'pg-prod', group: 'Pages', title: 'Products', subtitle: 'Inventory & stock', href: '#/products' },
  { id: 'pg-seeds', group: 'Pages', title: 'Seeds', subtitle: 'Seed stock & sales', href: '#/seeds' },
  { id: 'pg-inv', group: 'Pages', title: 'Invoices', subtitle: 'All sales bills', href: '#/invoices' },
  { id: 'pg-sup', group: 'Pages', title: 'Suppliers', subtitle: 'Vendors & payables', href: '#/suppliers' },
  { id: 'pg-pur', group: 'Pages', title: 'Purchases', subtitle: 'Supplier bills', href: '#/purchases' },
  { id: 'pg-ret', group: 'Pages', title: 'Returns', subtitle: 'Refunds & credit notes', href: '#/returns' },
  { id: 'pg-exp', group: 'Pages', title: 'Expenses', subtitle: 'Shop expenses', href: '#/expenses' },
  { id: 'pg-ana', group: 'Pages', title: 'Analytics', subtitle: 'Sales trends', href: '#/analytics' },
  { id: 'pg-pnl', group: 'Pages', title: 'Profit & Loss', subtitle: 'Margins & cost', href: '#/pnl' },
  { id: 'pg-mrg', group: 'Pages', title: 'Margin', subtitle: 'Invoice-level margin', href: '#/margin' },
  { id: 'pg-hlth', group: 'Pages', title: 'Shop Health', subtitle: 'Health metrics', href: '#/shop-health' },
  { id: 'pg-rep', group: 'Pages', title: 'Reports', subtitle: 'CSV, PDF & print exports', href: '#/reports' },
  { id: 'pg-shop', group: 'Pages', title: 'My Shop', subtitle: 'Logo, backup & settings', href: '#/myshop' },
];

const GROUP_ICON: Record<SearchGroup, React.ComponentType<{ className?: string }>> = {
  Pages: LayoutGrid,
  Customers: UsersRound,
  Invoices: FileText,
  Products: Boxes,
  Suppliers: Truck,
  Purchases: IndianRupee,
  Returns: RotateCcw,
  Expenses: Wallet,
};

function getExpensesUrl(): string {
  return `/api/expenses?from=2000-01-01&to=${todayStr()}`;
}

function readCachedSearchData(): SearchData {
  return {
    customers: api.peek<{ customers: Customer[] }>('/api/customers')?.customers || [],
    invoices:
      api.peek<{ invoices: (Invoice & { customerName?: string; customerPhone?: string })[] }>(
        '/api/invoices'
      )?.invoices || [],
    products: api.peek<{ products: ProductWithComputed[] }>('/api/products')?.products || [],
    suppliers: api.peek<{ suppliers: SupplierWithTotals[] }>('/api/suppliers')?.suppliers || [],
    purchases:
      api.peek<{ bills: (SupplierInvoice & { supplierName?: string })[] }>('/api/purchases')
        ?.bills || [],
    returns:
      api.peek<{ returns: (ReturnRecord & { invoiceNo?: string; customerName?: string })[] }>(
        '/api/returns'
      )?.returns || [],
    expenses: api.peek<{ expenses: Expense[] }>(getExpensesUrl())?.expenses || [],
  };
}

function matchTokens(haystack: string, tokens: string[]): boolean {
  const lower = haystack.toLowerCase();
  return tokens.every((t) => lower.includes(t));
}

function computeSearchResults(data: SearchData, rawQuery: string): SearchResultItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return QUICK_PAGES.slice(0, 6);

  const tokens = q.split(/\s+/).filter(Boolean);
  const perGroup = tokens.length > 0 ? 5 : 3;
  const out: SearchResultItem[] = [];

  // Customers (name, phone, address, 11-digit farmer_id)
  let count = 0;
  for (const c of data.customers) {
    if (count >= perGroup) break;
    const text = `${c.name || ''} ${c.phone || ''} ${c.address || ''} ${c.farmer_id || ''}`;
    if (!matchTokens(text, tokens)) continue;
    const subParts = [
      c.phone || '',
      c.farmer_id ? `ID: ${c.farmer_id}` : '',
      c.address || '',
    ].filter(Boolean);
    const due = Number(c.due || 0);
    out.push({
      id: `cust-${c.id}`,
      group: 'Customers',
      title: c.name,
      subtitle: subParts.join(' · ') || 'Customer',
      meta: due > 0 ? `Due ${formatRupees(due)}` : 'Cleared',
      metaTone: due > 0 ? 'due' : 'ok',
      href: `#/customer/${c.id}`,
    });
    count++;
  }

  // Invoices
  count = 0;
  for (const inv of data.invoices) {
    if (count >= perGroup) break;
    const text = `${inv.invoice_no || ''} ${inv.customerName || ''} ${inv.customerPhone || ''} ${inv.notes || ''} ${inv.invoice_date || ''} ${inv.total || ''}`;
    if (!matchTokens(text, tokens)) continue;
    const due = Number(inv.due || 0);
    out.push({
      id: `inv-${inv.id}`,
      group: 'Invoices',
      title: `${inv.invoice_no} · ${inv.customerName || 'Walk-in'}`,
      subtitle: `${fmtDate(inv.invoice_date)}${inv.notes ? ` · ${inv.notes}` : ''}`,
      meta: due > 0 ? `${formatRupees(inv.total)} (Due ${formatRupees(due)})` : formatRupees(inv.total),
      metaTone: due > 0 ? 'due' : 'default',
      href: `#/invoice/${inv.id}`,
    });
    count++;
  }

  // Products & Seeds
  count = 0;
  for (const p of data.products) {
    if (count >= perGroup) break;
    const text = `${p.name || ''} ${p.category || ''} ${p.unit || ''} ${p.base_unit || ''} ${p.pack_unit || ''} ${p.status || ''}`;
    if (!matchTokens(text, tokens)) continue;
    out.push({
      id: `prod-${p.id}`,
      group: 'Products',
      title: p.name,
      subtitle: `${p.category || 'General'} · Stock: ${p.display?.stockLabel || p.stock}`,
      meta: p.display?.priceText || formatRupees(p.price || p.price_pack || p.price_base || 0),
      metaTone: p.status === 'OUT' ? 'due' : 'default',
      href: `#/products?search=${encodeURIComponent(p.name)}`,
    });
    count++;
  }

  // Suppliers
  count = 0;
  for (const s of data.suppliers) {
    if (count >= perGroup) break;
    const text = `${s.name || ''} ${s.shop_name || ''} ${s.phone || ''} ${s.gst || ''} ${s.category || ''} ${s.address || ''}`;
    if (!matchTokens(text, tokens)) continue;
    const due = Number(s.totals?.total_due || 0);
    out.push({
      id: `sup-${s.id}`,
      group: 'Suppliers',
      title: s.name,
      subtitle: [s.shop_name, s.phone, s.category].filter(Boolean).join(' · ') || 'Supplier',
      meta: due > 0 ? `Due ${formatRupees(due)}` : 'Cleared',
      metaTone: due > 0 ? 'due' : 'ok',
      href: `#/supplier/${s.id}`,
    });
    count++;
  }

  // Purchases
  count = 0;
  for (const b of data.purchases) {
    if (count >= perGroup) break;
    const text = `${b.bill_no || ''} ${b.supplierName || ''} ${b.notes || ''} ${b.bill_date || ''} ${b.total || ''}`;
    if (!matchTokens(text, tokens)) continue;
    out.push({
      id: `pur-${b.id}`,
      group: 'Purchases',
      title: `${b.bill_no || 'Purchase Bill'} · ${b.supplierName || '-'}`,
      subtitle: `${fmtDate(b.bill_date)}${b.notes ? ` · ${b.notes}` : ''}`,
      meta: formatRupees(b.total),
      href: '#/purchases',
    });
    count++;
  }

  // Returns
  count = 0;
  for (const r of data.returns) {
    if (count >= perGroup) break;
    const text = `${r.product_name || ''} ${r.invoiceNo || ''} ${r.customerName || ''} ${r.reason || ''} ${r.return_date || ''}`;
    if (!matchTokens(text, tokens)) continue;
    out.push({
      id: `ret-${r.id}`,
      group: 'Returns',
      title: r.product_name,
      subtitle: `${r.customerName || 'Walk-in'} · ${fmtDate(r.return_date)}${r.reason ? ` · ${r.reason}` : ''}`,
      meta: formatRupees(r.amount),
      href: '#/returns',
    });
    count++;
  }

  // Expenses
  count = 0;
  for (const ex of data.expenses) {
    if (count >= perGroup) break;
    const text = `${ex.category || ''} ${ex.notes || ''} ${ex.expense_date || ''} ${ex.amount || ''}`;
    if (!matchTokens(text, tokens)) continue;
    out.push({
      id: `exp-${ex.id}`,
      group: 'Expenses',
      title: ex.category,
      subtitle: `${fmtDate(ex.expense_date)}${ex.notes ? ` · ${ex.notes}` : ''}`,
      meta: formatRupees(ex.amount),
      href: '#/expenses',
    });
    count++;
  }

  // Pages
  count = 0;
  for (const pg of QUICK_PAGES) {
    if (count >= 4) break;
    if (!matchTokens(`${pg.title} ${pg.subtitle}`, tokens)) continue;
    out.push(pg);
    count++;
  }

  return out;
}

function useGlobalSearchData(active: boolean) {
  const [data, setData] = useState<SearchData>(() => readCachedSearchData());
  const [loading, setLoading] = useState(false);
  const fetchedRef = useRef(false);

  const ensureLoaded = useCallback(async () => {
    const cached = readCachedSearchData();
    setData(cached);

    const expUrl = getExpensesUrl();
    const needsFetch =
      !api.peek('/api/customers') ||
      !api.peek('/api/invoices') ||
      !api.peek('/api/products') ||
      !api.peek('/api/suppliers') ||
      !api.peek('/api/purchases') ||
      !api.peek('/api/returns') ||
      !api.peek(expUrl);

    if (!needsFetch) {
      fetchedRef.current = true;
      return;
    }
    if (fetchedRef.current && loading) return;

    fetchedRef.current = true;
    setLoading(true);
    try {
      const [custRes, invRes, prodRes, supRes, purRes, retRes, expRes] =
        await Promise.allSettled([
          api.get<{ customers: Customer[] }>('/api/customers'),
          api.get<{ invoices: (Invoice & { customerName?: string; customerPhone?: string })[] }>(
            '/api/invoices'
          ),
          api.get<{ products: ProductWithComputed[] }>('/api/products'),
          api.get<{ suppliers: SupplierWithTotals[] }>('/api/suppliers'),
          api.get<{ bills: (SupplierInvoice & { supplierName?: string })[] }>('/api/purchases'),
          api.get<{ returns: (ReturnRecord & { invoiceNo?: string; customerName?: string })[] }>(
            '/api/returns'
          ),
          api.get<{ expenses: Expense[] }>(expUrl),
        ]);

      setData((prev) => ({
        customers: custRes.status === 'fulfilled' ? custRes.value.customers || [] : prev.customers,
        invoices: invRes.status === 'fulfilled' ? invRes.value.invoices || [] : prev.invoices,
        products: prodRes.status === 'fulfilled' ? prodRes.value.products || [] : prev.products,
        suppliers: supRes.status === 'fulfilled' ? supRes.value.suppliers || [] : prev.suppliers,
        purchases: purRes.status === 'fulfilled' ? purRes.value.bills || [] : prev.purchases,
        returns: retRes.status === 'fulfilled' ? retRes.value.returns || [] : prev.returns,
        expenses: expRes.status === 'fulfilled' ? expRes.value.expenses || [] : prev.expenses,
      }));
    } finally {
      setLoading(false);
    }
  }, [loading]);

  useEffect(() => {
    if (active) {
      void ensureLoaded();
    }
  }, [active, ensureLoaded]);

  return { data, loading };
}

function ResultsList({
  results,
  activeIdx,
  loading,
  query,
  onHover,
  onSelect,
}: {
  results: SearchResultItem[];
  activeIdx: number;
  loading: boolean;
  query: string;
  onHover: (idx: number) => void;
  onSelect: (item: SearchResultItem) => void;
}) {
  if (results.length === 0) {
    return (
      <div className="px-4 py-7 text-center text-xs text-slate-500 dark:text-neutral-400">
        {loading ? (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
            Searching your shop records...
          </span>
        ) : (
          <span>No matches found for &ldquo;{query.trim()}&rdquo;</span>
        )}
      </div>
    );
  }

  let lastGroup: SearchGroup | null = null;
  return (
    <div className="py-1.5">
      {!query.trim() && (
        <div className="px-3 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-neutral-500">
          Quick jump
        </div>
      )}
      {results.map((item, idx) => {
        const showGroupHeader = Boolean(query.trim()) && item.group !== lastGroup;
        lastGroup = item.group;
        const Icon = GROUP_ICON[item.group];
        const isActive = idx === activeIdx;
        return (
          <React.Fragment key={item.id}>
            {showGroupHeader && (
              <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-neutral-500 border-t border-slate-100 dark:border-neutral-800/80 first:border-t-0 first:pt-1">
                {item.group}
              </div>
            )}
            <button
              type="button"
              onMouseEnter={() => onHover(idx)}
              onClick={() => onSelect(item)}
              className={`w-full px-3 py-2 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                isActive
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-100'
                  : 'text-slate-800 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800/60'
              }`}
            >
              <span
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  isActive
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 dark:bg-neutral-800 text-slate-500 dark:text-neutral-400'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold truncate">{item.title}</span>
                <span className="block text-[11px] text-slate-500 dark:text-neutral-400 truncate">
                  {item.subtitle}
                </span>
              </span>
              {item.meta ? (
                <span
                  className={`text-[11px] font-mono tabular-nums font-medium shrink-0 ${
                    item.metaTone === 'due'
                      ? 'text-red-600 dark:text-red-400'
                      : item.metaTone === 'ok'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-600 dark:text-neutral-300'
                  }`}
                >
                  {item.meta}
                </span>
              ) : (
                <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-neutral-600 shrink-0" />
              )}
            </button>
          </React.Fragment>
        );
      })}
      {loading && (
        <div className="px-3 py-1.5 border-t border-slate-100 dark:border-neutral-800 text-[11px] text-slate-400 flex items-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin" />
          Loading more records...
        </div>
      )}
    </div>
  );
}

/**
 * Desktop header universal search input placed next to the Calculator button.
 * Supports Ctrl+K / Cmd+K focus, keyboard arrows, Enter to navigate, and Esc to close.
 */
export function GlobalSearchBar() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const { data, loading } = useGlobalSearchData(open);

  const results = useMemo(() => computeSearchResults(data, query), [data, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        if (window.matchMedia('(min-width: 768px)').matches && inputRef.current) {
          e.preventDefault();
          inputRef.current.focus();
          inputRef.current.select();
          setOpen(true);
        }
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const navigate = useCallback((item: SearchResultItem) => {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
    window.location.hash = item.href;
  }, []);

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter' && open && results[activeIdx]) {
      e.preventDefault();
      navigate(results[activeIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div ref={wrapRef} className="relative hidden md:block w-full max-w-sm">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 dark:text-neutral-500 absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={onInputKeyDown}
          placeholder="Search anything..."
          aria-label="Universal search"
          className="w-full h-8 pl-8 pr-12 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 transition-all"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
            className="absolute right-1.5 p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-neutral-200 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        ) : (
          <span className="pointer-events-none absolute right-2 text-[10px] font-medium text-slate-400 dark:text-neutral-500 hidden lg:inline">
            Ctrl+K
          </span>
        )}
      </div>

      {open && (
        <div
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 mt-1.5 w-[420px] max-w-[90vw] max-h-[420px] overflow-y-auto rounded-xl bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 shadow-2xl z-50"
        >
          <ResultsList
            results={results}
            activeIdx={activeIdx}
            loading={loading}
            query={query}
            onHover={setActiveIdx}
            onSelect={navigate}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Compact mobile header trigger + fullscreen search modal.
 */
export function MobileGlobalSearchButton() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const { data, loading } = useGlobalSearchData(open);
  const results = useMemo(() => computeSearchResults(data, query), [data, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const navigate = useCallback((item: SearchResultItem) => {
    setOpen(false);
    setQuery('');
    window.location.hash = item.href;
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search everything"
        title="Search everything"
        className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 text-emerald-50 flex items-center justify-center cursor-pointer transition-colors"
      >
        <Search className="w-4 h-4" strokeWidth={2} />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-start justify-center p-3 pt-14"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Universal search"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 shadow-2xl overflow-hidden flex flex-col max-h-[75vh]">
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-100 dark:border-neutral-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && results[activeIdx]) {
                    e.preventDefault();
                    navigate(results[activeIdx]);
                  } else if (e.key === 'Escape') {
                    setOpen(false);
                  }
                }}
                placeholder="Search customers, Farmer ID, invoices, items..."
                className="flex-1 min-w-0 bg-transparent text-sm text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear"
                  className="p-1 text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 px-1.5 py-1"
              >
                Done
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              <ResultsList
                results={results}
                activeIdx={activeIdx}
                loading={loading}
                query={query}
                onHover={setActiveIdx}
                onSelect={navigate}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
