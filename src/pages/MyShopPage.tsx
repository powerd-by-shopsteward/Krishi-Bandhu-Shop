import React, { useEffect, useState } from 'react';
import { Copy, Database, Download, Upload } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { Button, Card, Input, Label, Modal, PageHeader } from '../components/ui/Primitives.tsx';

export function MyShopPage() {
  const { settings, theme, toggleTheme, refreshSettings, toast, confirmAction } = useApp();
  const [shopName, setShopName] = useState(settings.shop_name);
  const [ownerName, setOwnerName] = useState(settings.owner_name);
  const [address, setAddress] = useState(settings.address);
  const [license, setLicense] = useState(settings.license);
  const [upi, setUpi] = useState(settings.upi);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email);
  const [logo, setLogo] = useState(settings.logo);
  const [saving, setSaving] = useState(false);

  const [schemaOpen, setSchemaOpen] = useState(false);
  const [schemaText, setSchemaText] = useState('');

  useEffect(() => {
    setShopName(settings.shop_name);
    setOwnerName(settings.owner_name);
    setAddress(settings.address);
    setLicense(settings.license);
    setUpi(settings.upi);
    setPhone(settings.phone);
    setEmail(settings.email);
    setLogo(settings.logo);
  }, [settings]);

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogo(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put('/api/settings', {
        shop_name: shopName.trim(),
        owner_name: ownerName.trim(),
        address: address.trim(),
        license: license.trim(),
        upi: upi.trim(),
        phone: phone.trim(),
        email: email.trim(),
        logo,
      });
      await refreshSettings();
      toast('Shop settings saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function downloadBackup() {
    try {
      const payload = await api.get<Record<string, unknown>>('/api/backup');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `krishi-bandhu-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Backup JSON downloaded', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Backup failed', 'error');
    }
  }

  async function handleRestore(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const ok = await confirmAction({
      title: 'Restore backup',
      message: 'Insert records from this JSON backup into your database?',
    });
    if (!ok) return;
    try {
      const json = JSON.parse(await file.text());
      const res = await api.post<{ ok: boolean; warnings: string[] }>('/api/restore', json);
      await refreshSettings();
      if (res.warnings?.length) {
        toast(`Restored with ${res.warnings.length} warnings`, 'info');
      } else {
        toast('Backup restored successfully', 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restore failed', 'error');
    } finally {
      e.target.value = '';
    }
  }

  async function openSchema() {
    try {
      const sql = await api.get<string>('/api/schema');
      setSchemaText(sql);
      setSchemaOpen(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load schema', 'error');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="My Shop"
        subtitle="Branding, backup, and database schema"
        actions={
          <button
            type="button"
            role="switch"
            aria-checked={theme === 'dark'}
            aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            onClick={toggleTheme}
            className="inline-flex items-center gap-2 h-8 px-1.5 pr-2.5 rounded-full bg-white dark:bg-[#1c1c1c] border border-emerald-950/12 dark:border-neutral-700 hover:border-emerald-600/40 dark:hover:border-emerald-500/40 shadow-sm cursor-pointer transition-colors"
          >
            <span
              className={`relative w-11 h-5 rounded-full transition-colors duration-200 flex items-center ${
                theme === 'dark' ? 'bg-emerald-600' : 'bg-amber-100 border border-amber-200/80'
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full bg-white shadow-sm flex items-center justify-center transition-transform duration-200 ease-out ${
                  theme === 'dark' ? 'translate-x-6' : 'translate-x-0.5'
                }`}
              >
                <img
                  src={
                    theme === 'dark'
                      ? '/assets/aistudio/moon_for_dark_mode_26aa4ac7.png'
                      : '/assets/aistudio/sun_for_light_mode_9f79c075.png'
                  }
                  alt=""
                  draggable={false}
                  className="w-3 h-3 object-contain"
                />
              </span>
            </span>
            <span className="text-xs font-medium text-slate-700 dark:text-neutral-200 whitespace-nowrap">
              {theme === 'dark' ? 'Dark' : 'Light'}
            </span>
          </button>
        }
      />

      <Card>
        <h2 className="font-display font-semibold text-sm mb-4">Shop Details & Branding</h2>
        <form onSubmit={(e) => void saveSettings(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <Label>Shop Name *</Label>
            <Input required value={shopName} onChange={(e) => setShopName(e.target.value)} />
          </div>
          <div>
            <Label>Owner Name *</Label>
            <Input required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Label>Address</Label>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div>
            <Label>License Number</Label>
            <Input value={license} onChange={(e) => setLicense(e.target.value)} />
          </div>
          <div>
            <Label>UPI ID (for QR payments)</Label>
            <Input value={upi} onChange={(e) => setUpi(e.target.value)} />
          </div>
          <div>
            <Label>Phone</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <Label>Email</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>

          <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pt-2">
            {logo && (
              <img src={logo} alt="Shop logo preview" className="h-16 w-16 object-contain border border-slate-200 dark:border-slate-700 rounded-lg p-1 bg-white" />
            )}
            <div className="flex gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="w-3.5 h-3.5" />
                Upload Logo
                <input type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
              </label>
              {logo && (
                <Button variant="ghost" size="sm" onClick={() => setLogo('')}>
                  Remove Logo
                </Button>
              )}
            </div>
          </div>

          <div className="sm:col-span-2 flex justify-end pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Settings'}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-sm">Backup, Restore & SQL Schema</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Download a full JSON backup or view the Supabase PostgreSQL schema.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => void downloadBackup()}>
            <Download className="w-3.5 h-3.5" />
            Backup JSON
          </Button>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[32px]">
            <Upload className="w-3.5 h-3.5" />
            Restore JSON
            <input type="file" accept=".json" className="hidden" onChange={(e) => void handleRestore(e)} />
          </label>
          <Button variant="ghost" size="sm" onClick={() => void openSchema()}>
            <Database className="w-3.5 h-3.5" />
            View SQL Schema
          </Button>
        </div>
      </Card>

      <Modal open={schemaOpen} title="Supabase SQL Schema (supabase/schema.sql)" onClose={() => setSchemaOpen(false)} maxWidth="max-w-4xl">
        <div className="flex justify-end gap-2 mb-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(schemaText);
              toast('Schema SQL copied to clipboard', 'success');
            }}
          >
            <Copy className="w-3.5 h-3.5" />
            Copy SQL
          </Button>
          <Button
            size="sm"
            onClick={() => {
              const blob = new Blob([schemaText], { type: 'text/sql' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'schema.sql';
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download className="w-3.5 h-3.5" />
            Download .sql
          </Button>
        </div>
        <pre className="bg-slate-950 text-slate-100 rounded-lg p-4 text-xs overflow-auto max-h-[60vh]">
          {schemaText}
        </pre>
      </Modal>
    </div>
  );
}
