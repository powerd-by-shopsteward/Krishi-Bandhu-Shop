import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../lib/api.ts';
import { buildUpiLink, fmtDate, formatRupees } from '../shared/formatters.ts';
import { DEFAULT_SETTINGS } from '../shared/constants.ts';
import type { PortalData } from '../shared/types.ts';
import { Card, EmptyState, LoadingState } from '../components/ui/Primitives.tsx';

export function PortalPage({ token }: { token: string }) {
  const [data, setData] = useState<PortalData | null>(null);
  const [qrUrl, setQrUrl] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await api.get<PortalData>(`/api/portal/${encodeURIComponent(token)}`);
        if (!active) return;
        setData(res);
        const upi = res.settings?.upi || DEFAULT_SETTINGS.upi;
        if (Number(res.customer.due) > 0 && upi) {
          const url = await QRCode.toDataURL(
            buildUpiLink(
              {
                upi,
                owner_name: res.settings?.owner_name || DEFAULT_SETTINGS.owner_name,
                shop_name: res.settings?.shop_name || DEFAULT_SETTINGS.shop_name,
              },
              Number(res.customer.due),
              `Due from ${res.customer.name}`
            ),
            { width: 220, margin: 1 }
          );
          if (active) setQrUrl(url);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load statement');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  if (loading) return <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-4"><LoadingState label="Loading account statement..." /></div>;
  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <EmptyState title="Statement unavailable" description={error || 'Invalid or expired link.'} />
        </Card>
      </div>
    );
  }

  const shop = { ...DEFAULT_SETTINGS, ...data.settings };
  const combined = [
    ...data.invoices.map((i) => ({
      id: `inv-${i.id}`,
      date: i.invoice_date,
      label: i.invoice_no,
      note: i.notes || 'Invoice',
      debit: Number(i.total),
      credit: 0,
    })),
    ...data.payments.map((p) => ({
      id: `pay-${p.id}`,
      date: p.payment_date,
      label: `Payment (${p.mode.toUpperCase()})`,
      note: p.notes || '',
      debit: 0,
      credit: Number(p.amount),
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 sm:p-6">
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        <Card className="text-center">
          {shop.logo && <img src={shop.logo} alt={shop.shop_name} className="h-14 mx-auto mb-2 object-contain" />}
          <h1 className="font-display text-xl font-bold">{shop.shop_name}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{shop.owner_name} · {shop.address}</p>
          {shop.phone && <p className="text-xs text-slate-500 dark:text-slate-400">Ph: {shop.phone}</p>}
        </Card>

        <Card>
          <div className="text-xs text-slate-500 dark:text-slate-400">Customer Statement</div>
          <div className="font-display text-lg font-bold mt-0.5">{data.customer.name}</div>
          {data.customer.phone && <div className="text-xs text-slate-500">{data.customer.phone}</div>}
          <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Total Billed</div>
              <div className="font-mono tabular-nums text-sm font-bold mt-0.5">{formatRupees(data.customer.total_bought)}</div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Total Paid</div>
              <div className="font-mono tabular-nums text-sm font-bold mt-0.5 text-emerald-700 dark:text-emerald-400">{formatRupees(data.customer.total_paid)}</div>
            </div>
            <div className="text-right">
              <div className="text-slate-500 dark:text-slate-400">Current Due</div>
              <div className="font-mono tabular-nums text-sm font-bold mt-0.5 text-red-600 dark:text-red-400">{formatRupees(data.customer.due)}</div>
            </div>
          </div>
        </Card>

        {qrUrl && (
          <Card className="text-center">
            <div className="text-sm font-semibold">Pay Due via UPI</div>
            <img src={qrUrl} alt="UPI QR code" className="w-44 h-44 mx-auto my-2" />
            <div className="font-mono text-xs text-slate-600 dark:text-slate-300">{shop.upi}</div>
            <div className="font-mono text-base font-bold mt-1">{formatRupees(data.customer.due)}</div>
          </Card>
        )}

        <Card className="p-0 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 font-display font-semibold text-sm">
            Transactions ({combined.length})
          </div>
          {combined.length === 0 ? (
            <EmptyState title="No transactions yet" />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {combined.map((tx) => (
                <div key={tx.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{tx.label}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {fmtDate(tx.date)}{tx.note ? ` · ${tx.note}` : ''}
                    </div>
                  </div>
                  <div className={`font-mono tabular-nums text-sm font-semibold shrink-0 ${tx.credit > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {tx.credit > 0 ? `+${formatRupees(tx.credit)}` : formatRupees(tx.debit)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
