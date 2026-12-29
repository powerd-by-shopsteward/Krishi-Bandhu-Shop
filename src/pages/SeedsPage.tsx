import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import { formatNum, formatRupees } from '../shared/formatters.ts';
import type { SeedsDashboardResponse } from '../shared/types.ts';
import { ProductFormModal } from '../components/ui/ProductFormModal.tsx';
import {
  Card,
  EmptyState,
  KpiCard,
  LoadingState,
  LoadMoreBar,
  PageHeader,
  useViewMode,
  useVisibleCount,
  ViewToggle,
} from '../components/ui/Primitives.tsx';

export function SeedsPage() {
  const { toast } = useApp();
  const { selectedSeason, seasonVersion } = useSeason();
  const seedsUrl = `/api/seeds?season=${encodeURIComponent(selectedSeason)}`;
  const cached = api.peek<SeedsDashboardResponse>(seedsUrl);
  const [data, setData] = useState<SeedsDashboardResponse | null>(() => cached || null);
  const [loading, setLoading] = useState(() => !cached);
  const [viewMode, setViewMode] = useViewMode('seeds', 'list');
  const [formOpen, setFormOpen] = useState(false);
  const { visibleCount, loadMore } = useVisibleCount(`seeds-${selectedSeason}`);

  useEffect(() => {
    const onQuickCreate = (e: Event) => {
      e.preventDefault();
      setFormOpen(true);
    };
    window.addEventListener('kb:quick-create', onQuickCreate);
    return () => window.removeEventListener('kb:quick-create', onQuickCreate);
  }, []);

  const load = useCallback(async () => {
    if (!api.peek<SeedsDashboardResponse>(seedsUrl)) setLoading(true);
    try {
      const res = await api.get<SeedsDashboardResponse>(seedsUrl);
      setData(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed loading seeds data', 'error');
    } finally {
      setLoading(false);
    }
  }, [seedsUrl, toast]);

  useEffect(() => {
    void load();
  }, [load, seasonVersion]);

  if (loading) return <LoadingState label="Loading seeds dashboard..." />;
  if (!data) return <EmptyState title="Unable to load seeds data" />;

  const isProfit = data.totalProfit >= 0;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Seeds Dashboard"
        subtitle="Stock, sales, and profit/loss for all seed products (orphaned deleted-invoice items excluded)."
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <KpiCard
          label="Seed stock (cost value)"
          value={formatRupees(data.totalStockCost)}
          sub={`Retail: ${formatRupees(data.totalStockRetail)} · Qty: ${formatNum(data.totalStockQty)}`}
          darkValueClass="dark:text-emerald-400"
        />
        <KpiCard
          label="Seed sales (revenue)"
          value={formatRupees(data.totalRevenue)}
          sub={`From ${data.soldItemsCount} items sold`}
          darkValueClass="dark:text-sky-400"
        />
        <KpiCard
          label={`Seed ${isProfit ? 'profit' : 'loss'}`}
          value={formatRupees(data.totalProfit)}
          sub={`Cost of goods: ${formatRupees(data.totalCost)}`}
          darkValueClass={isProfit ? 'dark:text-emerald-400' : 'dark:text-red-400'}
        />
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold">Seed inventory &amp; performance</h2>
          <ViewToggle value={viewMode} onChange={setViewMode} />
        </div>
        {data.rows.length === 0 ? (
          <EmptyState title='No products found with category "Seed".' />
        ) : viewMode === 'grid' ? (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.rows.slice(0, visibleCount).map((r) => (
              <div
                key={r.product.id}
                className="rounded-xl border border-slate-200/80 dark:border-emerald-900/45 bg-white dark:bg-[#132019] p-4 flex flex-col justify-between gap-3 transition-all duration-150 hover:border-emerald-600/45 dark:hover:border-emerald-500/45 hover:shadow-[0_12px_24px_-14px_rgba(6,78,59,0.28)] dark:hover:shadow-none hover:-translate-y-0.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {r.product.name}
                  </div>
                  <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 shrink-0">
                    {r.product.display.stockLabel}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-slate-100 dark:border-neutral-800 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Sold Qty</div>
                    <div className="font-mono tabular-nums font-medium mt-0.5">
                      {formatNum(r.soldQty)} {r.unit}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Revenue</div>
                    <div className="font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-400 mt-0.5">
                      {formatRupees(r.revenue)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Cost</div>
                    <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                      {formatRupees(r.cost)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Profit/Loss</div>
                    <div
                      className={`font-mono tabular-nums font-bold mt-0.5 ${
                        r.profit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatRupees(r.profit)}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="text-left px-4 py-2.5 font-medium">Product</th>
                  <th className="text-right px-4 py-2.5 font-medium">Stock</th>
                  <th className="text-right px-4 py-2.5 font-medium">Sold Qty</th>
                  <th className="text-right px-4 py-2.5 font-medium">Revenue</th>
                  <th className="text-right px-4 py-2.5 font-medium">Cost</th>
                  <th className="text-right px-4 py-2.5 font-medium">Profit/Loss</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.rows.slice(0, visibleCount).map((r) => (
                  <tr
                    key={r.product.id}
                    className="hover:bg-emerald-50/60 dark:hover:bg-neutral-800/60 transition-colors duration-150"
                  >
                    <td className="px-4 py-2.5 font-medium">{r.product.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.product.display.stockLabel}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatNum(r.soldQty)} {r.unit}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-blue-700 dark:text-blue-400">
                      {formatRupees(r.revenue)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                      {formatRupees(r.cost)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono tabular-nums font-bold ${
                        r.profit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatRupees(r.profit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.rows.length > 0 && (
          <LoadMoreBar
            shown={visibleCount}
            total={data.rows.length}
            label="seed products"
            onLoadMore={loadMore}
          />
        )}
      </Card>
      <ProductFormModal
        open={formOpen}
        initialCategory="Seed"
        onClose={() => setFormOpen(false)}
        onSaved={() => void load()}
      />
    </div>
  );
}
