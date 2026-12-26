import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { History, Plus } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { downloadPdfReport, printReport } from '../lib/reports.ts';
import { useListKeyboardNav } from '../lib/useListKeyboardNav.ts';
import { BASE_UNITS, PACK_UNITS, PRODUCT_CATEGORIES } from '../shared/constants.ts';
import { fmtDate, formatNum, formatRupees } from '../shared/formatters.ts';
import type { ProductBatch, ProductWithComputed } from '../shared/types.ts';
import {
  Button,
  Card,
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

export function ProductsPage({ initialSearch = '' }: { initialSearch?: string }) {
  const { settings, toast, confirmAction } = useApp();
  const cached = api.peek<{
    products: ProductWithComputed[];
    totalCostValue: number;
    totalRetailValue: number;
    lowStockCount: number;
    outOfStockCount: number;
  }>('/api/products');
  const [products, setProducts] = useState<ProductWithComputed[]>(() => cached?.products || []);
  const [summary, setSummary] = useState(() =>
    cached
      ? {
          totalCostValue: cached.totalCostValue,
          totalRetailValue: cached.totalRetailValue,
          lowStockCount: cached.lowStockCount,
          outOfStockCount: cached.outOfStockCount,
        }
      : {
          totalCostValue: 0,
          totalRetailValue: 0,
          lowStockCount: 0,
          outOfStockCount: 0,
        }
  );
  const [loading, setLoading] = useState(() => !cached);
  const [search, setSearch] = useState(initialSearch);
  const [catFilter, setCatFilter] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const [stockFilter, setStockFilter] = useState('');
  const [viewMode, setViewMode] = useViewMode('products', 'grid');
  const { visibleCount, loadMore } = useVisibleCount(`${search}|${catFilter}|${sortBy}|${stockFilter}`);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductWithComputed | null>(null);
  const [restockTarget, setRestockTarget] = useState<ProductWithComputed | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockType, setRestockType] = useState<'pack' | 'base'>('pack');
  const [historyTarget, setHistoryTarget] = useState<ProductWithComputed | null>(null);
  const [batches, setBatches] = useState<ProductBatch[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [batchesNeedsMigration, setBatchesNeedsMigration] = useState(false);

  // Form state
  const [fName, setFName] = useState('');
  const [fCat, setFCat] = useState('');
  const [fDual, setFDual] = useState(false);
  const [fUnit, setFUnit] = useState('kg');
  const [fPrice, setFPrice] = useState('0');
  const [fBaseUnit, setFBaseUnit] = useState('kg');
  const [fPackUnit, setFPackUnit] = useState('bag');
  const [fPackSize, setFPackSize] = useState('50');
  const [fPriceBase, setFPriceBase] = useState('0');
  const [fPricePack, setFPricePack] = useState('0');
  const [fCostBase, setFCostBase] = useState('0');
  const [fCostPack, setFCostPack] = useState('0');
  const [fStock, setFStock] = useState('0');
  const [fLow, setFLow] = useState('5');
  const [fPrimary, setFPrimary] = useState<'base_unit' | 'pack_unit'>('base_unit');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!api.peek('/api/products')) setLoading(true);
    try {
      const res = await api.get<{
        products: ProductWithComputed[];
        totalCostValue: number;
        totalRetailValue: number;
        lowStockCount: number;
        outOfStockCount: number;
      }>('/api/products');
      setProducts(res.products);
      setSummary({
        totalCostValue: res.totalCostValue,
        totalRetailValue: res.totalRetailValue,
        lowStockCount: res.lowStockCount,
        outOfStockCount: res.outOfStockCount,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading products', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (initialSearch) setSearch(initialSearch);
  }, [initialSearch]);

  function openForm(p?: ProductWithComputed | null) {
    setEditing(p || null);
    setFName(p?.name || '');
    setFCat(p?.category || '');
    setFDual(Boolean(p?.dual));
    setFUnit(p?.unit || 'kg');
    setFPrice(String(p?.price ?? 0));
    setFBaseUnit(p?.base_unit || 'kg');
    setFPackUnit(p?.pack_unit || 'bag');
    setFPackSize(String(p?.pack_size ?? 50));
    setFPriceBase(String(p?.price_base ?? 0));
    setFPricePack(String(p?.price_pack ?? 0));
    setFCostBase(String(p?.cost ?? 0));
    const initialPackCost =
      p?.dual && Number(p.cost) > 0 && Number(p.pack_size) > 0
        ? (Number(p.cost) * Number(p.pack_size)).toFixed(2)
        : '0';
    setFCostPack(initialPackCost);
    setFStock(String(p?.stock ?? 0));
    setFLow(String(p?.low_stock_alert ?? 5));
    setFPrimary(p?.primary_unit || 'base_unit');
    setFormOpen(true);
  }

  // Server-backed dual-unit cost sync (high-precision 4-decimal math on backend)
  async function syncDualCost(source: 'pack' | 'base', packVal: string, baseVal: string, sizeVal: string) {
    try {
      const res = await api.post<{ costBase: number; costPack: number }>(
        '/api/products/calc-dual-cost',
        source === 'pack'
          ? { pack_size: Number(sizeVal) || 1, cost_pack: Number(packVal) || 0 }
          : { pack_size: Number(sizeVal) || 1, cost_base: Number(baseVal) || 0 }
      );
      if (source === 'pack') setFCostBase(String(res.costBase));
      else setFCostPack(String(res.costPack));
    } catch {
      // ignore invalid partial typing
    }
  }

  // Server-backed dual-unit sell price sync (4 decimals for base unit like Cost)
  async function syncDualSell(source: 'pack' | 'base', packVal: string, baseVal: string, sizeVal: string) {
    try {
      const res = await api.post<{ costBase: number; costPack: number }>(
        '/api/products/calc-dual-cost',
        source === 'pack'
          ? { pack_size: Number(sizeVal) || 1, cost_pack: Number(packVal) || 0 }
          : { pack_size: Number(sizeVal) || 1, cost_base: Number(baseVal) || 0 }
      );
      if (source === 'pack') setFPriceBase(String(res.costBase));
      else setFPricePack(String(res.costPack));
    } catch {
      // ignore invalid partial typing
    }
  }

  async function openHistory(p: ProductWithComputed) {
    setHistoryTarget(p);
    setBatches([]);
    setBatchesNeedsMigration(false);
    setBatchesLoading(true);
    try {
      const res = await api.get<{ batches: ProductBatch[]; needsMigration?: boolean }>(
        `/api/products/${p.id}/batches`
      );
      setBatches(res.batches || []);
      setBatchesNeedsMigration(Boolean(res.needsMigration));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load cost history', 'error');
    } finally {
      setBatchesLoading(false);
    }
  }

  async function saveProduct(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = fDual
        ? {
            name: fName.trim(),
            category: fCat,
            dual: true,
            base_unit: fBaseUnit,
            pack_unit: fPackUnit,
            pack_size: Number(fPackSize) || 1,
            price_base: Number(fPriceBase) || 0,
            price_pack: Number(fPricePack) || 0,
            cost: Number(fCostBase) || 0,
            cost_pack: Number(fCostPack) || 0,
            stock: Number(fStock) || 0,
            low_stock_alert: Number(fLow) || 0,
            primary_unit: fPrimary,
          }
        : {
            name: fName.trim(),
            category: fCat,
            dual: false,
            unit: fUnit,
            price: Number(fPrice) || 0,
            cost: Number(fCostBase) || 0,
            stock: Number(fStock) || 0,
            low_stock_alert: Number(fLow) || 0,
          };

      if (editing) {
        await api.put(`/api/products/${editing.id}`, payload);
        toast('Product updated', 'success');
      } else {
        const res = await api.post<{ updatedExisting?: boolean }>('/api/products', payload);
        toast(
          res.updatedExisting ? 'Existing matching product updated' : 'Product added',
          res.updatedExisting ? 'info' : 'success'
        );
      }
      setFormOpen(false);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function submitRestock(e: React.FormEvent) {
    e.preventDefault();
    if (!restockTarget) return;
    try {
      await api.post(`/api/products/${restockTarget.id}/restock`, {
        qty: Number(restockQty),
        add_type: restockTarget.dual ? restockType : 'base',
      });
      toast('Stock updated', 'success');
      setRestockTarget(null);
      setRestockQty('');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restock failed', 'error');
    }
  }

  async function handleDelete(p: ProductWithComputed) {
    const ok = await confirmAction({
      title: 'Confirm delete',
      message: `Delete "${p.name}"?`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/products/${p.id}`);
      toast('Product deleted', 'success');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return [...set].sort();
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const arr = products.filter((p) => {
      const hay = `${p.name} ${p.category || ''} ${p.unit || ''} ${p.base_unit || ''} ${p.pack_unit || ''} ${p.pack_size || ''}`.toLowerCase();
      if (q && !hay.includes(q)) return false;
      if (catFilter && p.category !== catFilter) return false;
      if (stockFilter === 'low' && p.status === 'OK') return false;
      if (stockFilter === 'out' && p.status !== 'OUT') return false;
      return true;
    });
    if (sortBy === 'name') arr.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortBy === 'name-desc') arr.sort((a, b) => b.name.localeCompare(a.name));
    else if (sortBy === 'stock') arr.sort((a, b) => Number(a.stock) - Number(b.stock));
    else if (sortBy === 'stock-desc') arr.sort((a, b) => Number(b.stock) - Number(a.stock));
    return arr;
  }, [products, search, catFilter, sortBy, stockFilter]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const { rowProps, isRowActive } = useListKeyboardNav({
    items: visibleItems,
    onOpen: (p) => openForm(p),
    resetKey: `${search}|${catFilter}|${sortBy}|${stockFilter}`,
    disabled: loading || formOpen || Boolean(restockTarget) || Boolean(historyTarget),
    rowIdPrefix: 'prod-row',
  });

  const allSingleUnits = useMemo(
    () => [...new Set([...BASE_UNITS, ...PACK_UNITS])],
    []
  );

  const kpis: [string, string | number][] = [
    ['Total Products', products.length],
    ['Low Stock', summary.lowStockCount],
    ['Out of Stock', summary.outOfStockCount],
    ['Stock Cost', formatRupees(summary.totalCostValue)],
    ['Retail Value', formatRupees(summary.totalRetailValue)],
  ];
  const tables = [
    {
      head: ['Product', 'Pack/Unit', 'Stock', 'Cost', 'Sell', 'Status'],
      rows: products.map((p) => [
        p.name,
        p.display.subline,
        p.display.stockLabel,
        formatRupees(p.cost),
        p.display.priceText,
        p.status,
      ]),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Products & Inventory"
        subtitle={`${filtered.length} of ${products.length} products`}
        actions={
          <>
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <Button size="sm" onClick={() => openForm(null)}>
              <Plus className="w-3.5 h-3.5" />
              Add Product
            </Button>
            <ReportActions
              onPrint={() => printReport(settings, 'Stock Report', kpis, tables)}
              onPdf={() => downloadPdfReport(settings, 'Stock Report', kpis, tables)}
            />
          </>
        }
      />

      {/* Money summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        <KpiCard
          label="Total stock cost (money invested)"
          value={formatRupees(summary.totalCostValue)}
          darkValueClass="dark:text-amber-400"
        />
        <KpiCard
          label="Total retail value (potential sales)"
          value={formatRupees(summary.totalRetailValue)}
          darkValueClass="dark:text-emerald-400"
        />
      </div>

      {/* Filters */}
      <Card className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <Label>Search</Label>
          <Input
            data-kb-list-search="true"
            placeholder="Name, pack size, category... (press /)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <Label>Category</Label>
          <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Sort</Label>
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="name">Name (A-Z)</option>
            <option value="name-desc">Name (Z-A)</option>
            <option value="stock">Stock (low first)</option>
            <option value="stock-desc">Stock (high first)</option>
          </Select>
        </div>
        <div>
          <Label>Stock state</Label>
          <Select value={stockFilter} onChange={(e) => setStockFilter(e.target.value)}>
            <option value="">All</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </Select>
        </div>
      </Card>

      {loading ? (
        <LoadingState label="Loading inventory..." />
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            title="No products match"
            action={
              <Button size="sm" onClick={() => openForm(null)}>
                + Add Product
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
                  <th className="text-left px-4 py-3 font-medium">Product</th>
                  <th className="text-left px-4 py-3 font-medium">Category</th>
                  <th className="text-left px-4 py-3 font-medium">Stock</th>
                  <th className="text-right px-4 py-3 font-medium">Cost Value</th>
                  <th className="text-right px-4 py-3 font-medium">Retail Value</th>
                  <th className="text-center px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {visibleItems.map((p, idx) => (
                  <tr
                    key={p.id}
                    {...rowProps(idx)}
                    onClick={() => openForm(p)}
                    className={`transition-colors duration-150 cursor-pointer ${
                      isRowActive(idx)
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/50'
                        : 'hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {p.display.subline}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {p.category || 'General'}
                      <span className="text-slate-400 dark:text-neutral-500">
                        {' '}· {p.dual ? 'Dual' : 'Single'}
                      </span>
                    </td>
                    <td
                      className={`px-4 py-3 font-mono tabular-nums text-xs sm:text-sm font-semibold whitespace-nowrap ${
                        p.status === 'OUT'
                          ? 'text-slate-400'
                          : p.status === 'LOW'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {p.display.fullText}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                      {formatRupees(p.costValue)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {formatRupees(p.retailValue)}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span
                        className={`text-[11px] font-semibold ${
                          p.status === 'OUT'
                            ? 'text-red-600 dark:text-red-400'
                            : p.status === 'LOW'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          className="text-emerald-700 dark:text-emerald-400"
                          onClick={() => {
                            setRestockTarget(p);
                            setRestockType(p.dual ? 'pack' : 'base');
                            setRestockQty('');
                          }}
                        >
                          + Stock
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Cost History (FIFO)"
                          aria-label="Cost History"
                          onClick={() => void openHistory(p)}
                        >
                          <History className="w-3.5 h-3.5" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openForm(p)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 dark:text-red-400"
                          onClick={() => void handleDelete(p)}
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
            label="products"
            onLoadMore={loadMore}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {visibleItems.map((p, idx) => (
            <Card
              key={p.id}
              {...rowProps(idx)}
              className={`flex flex-col justify-between gap-3 transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/40 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5 ${
                isRowActive(idx) ? 'ring-2 ring-emerald-500/70 border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/40' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-sm text-slate-900 dark:text-slate-100 leading-snug">
                    {p.name}
                  </h3>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      p.status === 'OUT'
                        ? 'text-red-600 dark:text-red-400'
                        : p.status === 'LOW'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {p.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {[p.category || 'General', p.dual ? 'Dual unit' : 'Single unit'].join(' · ')}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{p.display.subline}</p>
                <p
                  className={`font-mono tabular-nums text-sm font-semibold mt-2 ${
                    p.status === 'OUT'
                      ? 'text-slate-400'
                      : p.status === 'LOW'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {p.display.fullText}
                </p>
              </div>

              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>
                    Cost: <strong className="text-amber-700 dark:text-amber-400">{formatRupees(p.costValue)}</strong>
                  </span>
                  <span>
                    Retail: <strong className="text-emerald-700 dark:text-emerald-400">{formatRupees(p.retailValue)}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="flex-1 text-emerald-700 dark:text-emerald-400"
                    onClick={() => {
                      setRestockTarget(p);
                      setRestockType(p.dual ? 'pack' : 'base');
                      setRestockQty('');
                    }}
                  >
                    + Stock
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Cost History (FIFO)"
                    aria-label="Cost History"
                    onClick={() => void openHistory(p)}
                  >
                    <History className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openForm(p)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 dark:text-red-400"
                    onClick={() => void handleDelete(p)}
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
              label="products"
              onLoadMore={loadMore}
            />
          </Card>
        </div>
      )}

      {/* Product Add/Edit Modal */}
      <Modal
        open={formOpen}
        title={editing ? 'Edit product' : 'New product'}
        onClose={() => setFormOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={(e) => void saveProduct(e)} className="flex flex-col gap-3.5">
          <div>
            <Label>Name *</Label>
            <Input required value={fName} onChange={(e) => setFName(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label>Category</Label>
              <Select value={fCat} onChange={(e) => setFCat(e.target.value)}>
                <option value="">-- Select category --</option>
                {PRODUCT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Unit mode</Label>
              <Select value={fDual ? 'yes' : 'no'} onChange={(e) => setFDual(e.target.value === 'yes')}>
                <option value="no">No — single unit</option>
                <option value="yes">Yes — loose + pack</option>
              </Select>
            </div>
          </div>

          {!fDual ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label>Unit</Label>
                <Select value={fUnit} onChange={(e) => setFUnit(e.target.value)}>
                  {allSingleUnits.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Sell price / unit (₹)</Label>
                <Input type="number" step="any" value={fPrice} onChange={(e) => setFPrice(e.target.value)} />
              </div>
              <div>
                <Label>Cost price / unit (₹)</Label>
                <Input type="number" step="any" value={fCostBase} onChange={(e) => setFCostBase(e.target.value)} />
              </div>
              <div>
                <Label>Stock</Label>
                <Input type="number" step="any" value={fStock} onChange={(e) => setFStock(e.target.value)} />
              </div>
              <div>
                <Label>Low alert at</Label>
                <Input type="number" value={fLow} onChange={(e) => setFLow(e.target.value)} />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label>Base unit</Label>
                  <Select value={fBaseUnit} onChange={(e) => setFBaseUnit(e.target.value)}>
                    {BASE_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Pack unit</Label>
                  <Select value={fPackUnit} onChange={(e) => setFPackUnit(e.target.value)}>
                    {PACK_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>
                    1 {fPackUnit} = ? {fBaseUnit}
                  </Label>
                  <Input
                    type="number"
                    step="any"
                    value={fPackSize}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFPackSize(next);
                      void syncDualCost('pack', fCostPack, fCostBase, next);
                      void syncDualSell('pack', fPricePack, fPriceBase, next);
                    }}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>Sell / {fBaseUnit} (₹) — 4 decimals</Label>
                  <Input
                    type="number"
                    step="any"
                    value={fPriceBase}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFPriceBase(next);
                      void syncDualSell('base', fPricePack, next, fPackSize);
                    }}
                  />
                </div>
                <div>
                  <Label>Sell / {fPackUnit} (₹) — syncs via server</Label>
                  <Input
                    type="number"
                    step="any"
                    value={fPricePack}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFPricePack(next);
                      void syncDualSell('pack', next, fPriceBase, fPackSize);
                    }}
                  />
                </div>
                <div>
                  <Label>Cost / {fBaseUnit} (₹) — 4 decimals</Label>
                  <Input
                    type="number"
                    step="any"
                    value={fCostBase}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFCostBase(next);
                      void syncDualCost('base', fCostPack, next, fPackSize);
                    }}
                  />
                </div>
                <div>
                  <Label>Cost / {fPackUnit} (₹) — syncs via server</Label>
                  <Input
                    type="number"
                    step="any"
                    value={fCostPack}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFCostPack(next);
                      void syncDualCost('pack', next, fCostBase, fPackSize);
                    }}
                  />
                </div>
                <div>
                  <Label>Stock ({fBaseUnit})</Label>
                  <Input type="number" step="any" value={fStock} onChange={(e) => setFStock(e.target.value)} />
                </div>
                <div>
                  <Label>Low alert ({fBaseUnit})</Label>
                  <Input type="number" value={fLow} onChange={(e) => setFLow(e.target.value)} />
                </div>
              </div>
              <div>
                <Label>Primary display</Label>
                <Select
                  value={fPrimary}
                  onChange={(e) => setFPrimary(e.target.value as 'base_unit' | 'pack_unit')}
                >
                  <option value="base_unit">Base unit first</option>
                  <option value="pack_unit">Pack unit first</option>
                </Select>
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Update' : 'Save'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Restock Modal */}
      <Modal
        open={Boolean(restockTarget)}
        title={restockTarget ? `Restock: ${restockTarget.name}` : 'Restock'}
        onClose={() => setRestockTarget(null)}
        maxWidth="max-w-md"
      >
        {restockTarget && (
          <form onSubmit={(e) => void submitRestock(e)} className="flex flex-col gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Current stock: <strong>{restockTarget.display.fullText}</strong>
            </p>
            {restockTarget.dual && (
              <div>
                <Label>Adding by</Label>
                <Select
                  value={restockType}
                  onChange={(e) => setRestockType(e.target.value as 'pack' | 'base')}
                >
                  <option value="pack">
                    {restockTarget.pack_unit} (1 {restockTarget.pack_unit} = {restockTarget.pack_size}{' '}
                    {restockTarget.base_unit})
                  </option>
                  <option value="base">{restockTarget.base_unit}</option>
                </Select>
              </div>
            )}
            <div>
              <Label>Quantity to add *</Label>
              <Input
                type="number"
                step="0.01"
                required
                autoFocus
                placeholder="e.g. 5"
                value={restockQty}
                onChange={(e) => setRestockQty(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setRestockTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Add Stock</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* FIFO Cost History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        title={historyTarget ? `Cost History (FIFO): ${historyTarget.name}` : 'Cost History'}
        onClose={() => setHistoryTarget(null)}
        maxWidth="max-w-2xl"
      >
        {historyTarget && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-slate-600 dark:text-neutral-400">
              Oldest batches sell first (FIFO). Current saved cost:{' '}
              <strong className="font-mono text-slate-900 dark:text-neutral-100">
                ₹{Number(historyTarget.cost || 0).toFixed(4)}
              </strong>{' '}
              / {historyTarget.dual ? historyTarget.base_unit : historyTarget.unit}.
            </p>
            {batchesLoading ? (
              <LoadingState label="Loading batch history..." />
            ) : batchesNeedsMigration ? (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
                Run the updated <code className="font-mono">supabase/schema.sql</code> in your Supabase SQL Editor to enable FIFO cost batch history tracking.
              </div>
            ) : batches.length === 0 ? (
              <EmptyState
                title="No cost batches yet"
                description="Add an itemized purchase bill or restock this product to start tracking batch cost history."
              />
            ) : (
              (() => {
                const nextIdx = batches.findIndex((b) => Number(b.qty_remaining || 0) > 0);
                const unitLabel = historyTarget.dual ? historyTarget.base_unit || '' : historyTarget.unit || '';
                return (
                  <div className="overflow-x-auto max-h-[55vh]">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
                          <th className="text-left py-2 pr-3 font-medium">Date</th>
                          <th className="text-left py-2 pr-3 font-medium">Source</th>
                          <th className="text-right py-2 pr-3 font-medium">Cost / {unitLabel}</th>
                          <th className="text-right py-2 pr-3 font-medium">Received</th>
                          <th className="text-right py-2 pr-3 font-medium">Remaining</th>
                          <th className="text-right py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                        {batches.map((b, idx) => {
                          const rem = Number(b.qty_remaining || 0);
                          const isNext = idx === nextIdx;
                          return (
                            <tr
                              key={b.id}
                              className={isNext ? 'bg-emerald-50/60 dark:bg-emerald-500/10' : ''}
                            >
                              <td className="py-2.5 pr-3 text-xs tabular-nums">{fmtDate(b.received_date)}</td>
                              <td className="py-2.5 pr-3 text-xs capitalize text-slate-600 dark:text-neutral-300">
                                {b.source}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">
                                ₹{Number(b.unit_cost || 0).toFixed(4)}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-xs text-slate-500">
                                {formatNum(b.qty_received)} {unitLabel}
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium">
                                {formatNum(rem)} {unitLabel}
                              </td>
                              <td className="py-2.5 text-right text-[11px] font-semibold whitespace-nowrap">
                                {rem <= 0 ? (
                                  <span className="text-slate-400">Sold out</span>
                                ) : isNext ? (
                                  <span className="text-emerald-700 dark:text-emerald-400">Selling next</span>
                                ) : (
                                  <span className="text-amber-700 dark:text-amber-400">Queued</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })()
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
