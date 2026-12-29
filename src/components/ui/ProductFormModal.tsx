import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.ts';
import { useApp } from '../../context/AppContext.tsx';
import { BASE_UNITS, PACK_UNITS, PRODUCT_CATEGORIES } from '../../shared/constants.ts';
import type { ProductWithComputed } from '../../shared/types.ts';
import { Button, Input, Label, Modal, Select } from './Primitives.tsx';

export function ProductFormModal({
  open,
  existing,
  initialName = '',
  initialCategory = '',
  onClose,
  onSaved,
}: {
  open: boolean;
  existing?: ProductWithComputed | null;
  initialName?: string;
  initialCategory?: string;
  onClose: () => void;
  onSaved: (product: ProductWithComputed, meta: { updatedExisting?: boolean }) => void;
}) {
  const { toast } = useApp();
  const nameRef = useRef<HTMLInputElement>(null);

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

  const allSingleUnits = useMemo(() => [...new Set([...BASE_UNITS, ...PACK_UNITS])], []);

  useEffect(() => {
    if (!open) return;
    const p = existing || null;
    setFName(p?.name ?? initialName);
    setFCat(p?.category ?? initialCategory);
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
    requestAnimationFrame(() => nameRef.current?.focus());
  }, [open, existing, initialName, initialCategory]);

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
      // ignore partial typing
    }
  }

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
      // ignore partial typing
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

      if (existing) {
        const res = await api.put<{ product: ProductWithComputed }>(
          `/api/products/${existing.id}`,
          payload
        );
        toast('Product updated', 'success');
        onSaved(res.product, {});
      } else {
        const res = await api.post<{ product: ProductWithComputed; updatedExisting?: boolean }>(
          '/api/products',
          payload
        );
        toast(
          res.updatedExisting ? 'Existing matching product updated' : 'Product added',
          res.updatedExisting ? 'info' : 'success'
        );
        onSaved(res.product, { updatedExisting: res.updatedExisting });
      }
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={existing ? 'Edit product' : 'New product'}
      onClose={onClose}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={(e) => void saveProduct(e)} className="flex flex-col gap-3.5">
        <div>
          <Label>Name *</Label>
          <Input
            ref={nameRef}
            required
            value={fName}
            onChange={(e) => setFName(e.target.value)}
            placeholder="Product name"
          />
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
