import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Copy,
  Database,
  Download,
  FileDown,
  FileJson,
  ImagePlus,
  Keyboard,
  Lightbulb,
  Loader2,
  Store,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { useSeason } from '../context/SeasonContext.tsx';
import type { FullBackupPayload } from '../shared/types.ts';
import { fmtDate, todayStr } from '../shared/formatters.ts';
import { downloadSeasonBackupAndReport } from '../lib/seasonExport.ts';
import { Button, Card, Input, Label, Modal, PageHeader } from '../components/ui/Primitives.tsx';

type AddIntent = 'backup' | 'customers' | 'logo';

interface CustomerImportRow {
  name: string;
  phone: string;
  address: string;
  joined_date: string;
}

interface DetectedUpload {
  fileName: string;
  sizeBytes: number;
  kind: 'backup' | 'customers' | 'logo' | 'unknown';
  headline: string;
  suggestion: string;
  warning?: string;
  // Backup metadata
  backupPayload?: Record<string, unknown>;
  backupCounts?: { label: string; count: number }[];
  backupHasLogo?: boolean;
  // Customers metadata
  customerRows?: CustomerImportRow[];
  detectedColumns?: string[];
  // Logo metadata
  logoDataUrl?: string;
  logoDimensions?: string;
}

const BACKUP_TABLE_KEYS: { key: string; label: string }[] = [
  { key: 'customers', label: 'Customers' },
  { key: 'products', label: 'Products' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'invoice_items', label: 'Line items' },
  { key: 'payments', label: 'Payments' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'supplier_invoices', label: 'Purchase bills' },
  { key: 'supplier_payments', label: 'Supplier payments' },
  { key: 'returns', label: 'Returns' },
  { key: 'expenses', label: 'Expenses' },
];

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readImageDimensions(dataUrl: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(`${img.naturalWidth} × ${img.naturalHeight} px`);
    img.onerror = () => resolve(undefined);
    img.src = dataUrl;
  });
}

function mapCustomerArray(list: unknown[]): CustomerImportRow[] {
  return list
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object' && (r as Record<string, unknown>).name))
    .map((r) => ({
      name: String(r.name).trim(),
      phone: r.phone ? String(r.phone).trim() : '',
      address: r.address ? String(r.address).trim() : '',
      joined_date: r.joined_date ? String(r.joined_date).slice(0, 10) : todayStr(),
    }))
    .filter((r) => r.name.length > 0);
}

export function MyShopPage() {
  const { settings, theme, toggleTheme, refreshSettings, toast, confirmAction } = useApp();
  const { seasons, activeSeason, selectedSeason } = useSeason();
  const [shopName, setShopName] = useState(settings.shop_name);
  const [ownerName, setOwnerName] = useState(settings.owner_name);
  const [address, setAddress] = useState(settings.address);
  const [license, setLicense] = useState(settings.license);
  const [upi, setUpi] = useState(settings.upi);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email);
  const [logo, setLogo] = useState(settings.logo);
  const [saving, setSaving] = useState(false);

  const [addIntent, setAddIntent] = useState<AddIntent>('backup');
  const [detected, setDetected] = useState<DetectedUpload | null>(null);
  const [applyingImport, setApplyingImport] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [schemaOpen, setSchemaOpen] = useState(false);
  const [schemaText, setSchemaText] = useState('');

  const [exportSeasonId, setExportSeasonId] = useState('');
  const [exportingSeason, setExportingSeason] = useState(false);

  useEffect(() => {
    if (!seasons.length) {
      setExportSeasonId('');
      return;
    }
    if (exportSeasonId && seasons.some((s) => s.id === exportSeasonId)) return;
    const fromSelected = seasons.find((s) => s.id === selectedSeason);
    setExportSeasonId(fromSelected?.id || activeSeason?.id || seasons[0].id);
  }, [seasons, activeSeason, selectedSeason, exportSeasonId]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const upiInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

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

  const hasUnsavedChanges =
    shopName !== settings.shop_name ||
    ownerName !== settings.owner_name ||
    address !== settings.address ||
    license !== settings.license ||
    upi !== settings.upi ||
    phone !== settings.phone ||
    email !== settings.email ||
    logo !== settings.logo;

  const setupSuggestions = useMemo(() => {
    const items: { title: string; actionLabel: string; onClick: () => void }[] = [];
    if (!logo) {
      items.push({
        title: 'Add a shop logo so it prints sharply at the top of 58mm receipts.',
        actionLabel: 'Add logo',
        onClick: () => {
          setAddIntent('logo');
          logoInputRef.current?.click();
        },
      });
    }
    if (!upi.trim()) {
      items.push({
        title: 'Add your UPI ID to show a scan-to-pay QR code on unpaid bills.',
        actionLabel: 'Add UPI ID',
        onClick: () => upiInputRef.current?.focus(),
      });
    }
    if (!phone.trim()) {
      items.push({
        title: 'Add a phone number so customers can reach you from printed invoices.',
        actionLabel: 'Add phone',
        onClick: () => phoneInputRef.current?.focus(),
      });
    }
    return items;
  }, [logo, upi, phone]);

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogo(reader.result);
        toast('Logo loaded — click Save Changes to apply', 'info');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function inspectSelectedFile(file: File) {
    const lower = file.name.toLowerCase();
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(lower);
    const isJson = lower.endsWith('.json') || file.type === 'application/json';
    const isCsv = lower.endsWith('.csv') || file.type === 'text/csv';

    if (isImage) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image')));
        reader.onerror = () => reject(new Error('Could not read image'));
        reader.readAsDataURL(file);
      });
      const dims = await readImageDimensions(dataUrl);
      const isLarge = file.size > 500 * 1024;
      setDetected({
        fileName: file.name,
        sizeBytes: file.size,
        kind: 'logo',
        headline: `Image detected${dims ? ` (${dims})` : ''}`,
        suggestion:
          addIntent !== 'logo'
            ? 'You selected an image file. We suggest using it as your Shop Logo for invoices and 58mm thermal printing.'
            : 'Ready to use as your Shop Logo. Remember to click Save Changes after applying.',
        warning: isLarge
          ? `This image is ${formatFileSize(file.size)}. A smaller high-contrast PNG or JPG (under 500 KB) prints faster on Bluetooth 58mm printers and keeps backups light.`
          : undefined,
        logoDataUrl: dataUrl,
        logoDimensions: dims,
      });
      return;
    }

    if (isJson) {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);

        // Plain array -> customer list
        if (Array.isArray(parsed)) {
          const rows = mapCustomerArray(parsed);
          setDetected({
            fileName: file.name,
            sizeBytes: file.size,
            kind: rows.length > 0 ? 'customers' : 'unknown',
            headline: rows.length > 0 ? `Customer list detected (${rows.length} rows)` : 'No customer rows found',
            suggestion:
              rows.length > 0
                ? addIntent === 'backup'
                  ? `This JSON is a customer list rather than a full backup. We suggest importing ${rows.length} customers instead.`
                  : `Found ${rows.length} valid customers ready to add.`
                : 'Each item in the JSON array needs a "name" field.',
            customerRows: rows,
            detectedColumns: rows.length ? ['name', 'phone', 'address', 'joined_date'] : [],
          });
          return;
        }

        if (parsed && typeof parsed === 'object') {
          const obj = parsed as Record<string, unknown>;
          const counts = BACKUP_TABLE_KEYS.map(({ key, label }) => {
            const val = obj[key];
            return { label, count: Array.isArray(val) ? val.length : 0 };
          }).filter((c) => c.count > 0);
          const hasSettings = Boolean(obj.settings && typeof obj.settings === 'object');
          const hasBackupLogo = Boolean(
            hasSettings && (obj.settings as Record<string, unknown>).logo
          );
          const isFullBackup =
            hasSettings ||
            counts.some((c) => c.label !== 'Customers') ||
            Boolean(obj.version || obj.exported_at);

          if (isFullBackup) {
            const totalRows = counts.reduce((acc, c) => acc + c.count, 0);
            const customerOnlyArr = Array.isArray(obj.customers) ? mapCustomerArray(obj.customers) : [];
            setDetected({
              fileName: file.name,
              sizeBytes: file.size,
              kind: 'backup',
              headline: `Full shop backup detected (${totalRows.toLocaleString('en-IN')} records)`,
              suggestion:
                addIntent === 'customers'
                  ? `This file contains a full shop backup${customerOnlyArr.length ? ` (including ${customerOnlyArr.length} customers)` : ''}. We suggest restoring the full backup, or you can import only the customers below.`
                  : `Restore this backup to load all detected tables${hasBackupLogo ? ' and your shop logo' : ''}.`,
              backupPayload: obj,
              backupCounts: counts,
              backupHasLogo: hasBackupLogo,
              customerRows: customerOnlyArr.length ? customerOnlyArr : undefined,
            });
            return;
          }

          if (Array.isArray(obj.customers)) {
            const rows = mapCustomerArray(obj.customers);
            setDetected({
              fileName: file.name,
              sizeBytes: file.size,
              kind: 'customers',
              headline: `Customer list detected (${rows.length} rows)`,
              suggestion: `Found ${rows.length} valid customers inside this JSON file. Import them directly into Customers.`,
              customerRows: rows,
              detectedColumns: ['name', 'phone', 'address', 'joined_date'],
            });
            return;
          }
        }

        setDetected({
          fileName: file.name,
          sizeBytes: file.size,
          kind: 'unknown',
          headline: 'Unrecognized JSON format',
          suggestion:
            'Upload a full Krishi Bandhu backup JSON, or a CSV/JSON customer list containing a "name" field.',
        });
      } catch {
        setDetected({
          fileName: file.name,
          sizeBytes: file.size,
          kind: 'unknown',
          headline: 'Could not read JSON file',
          suggestion: 'Make sure the file is valid, uncorrupted JSON exported from your shop backup.',
        });
      }
      return;
    }

    if (isCsv) {
      try {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) {
          setDetected({
            fileName: file.name,
            sizeBytes: file.size,
            kind: 'unknown',
            headline: 'CSV file appears empty',
            suggestion: 'Add a header row (name, phone, address, joined_date) and at least one customer row.',
          });
          return;
        }
        const rawHeaders = parseCsvLine(lines[0]);
        const headers = rawHeaders.map((h) => h.toLowerCase());
        const nameIdx = headers.findIndex((h) => h.includes('name'));
        const phoneIdx = headers.findIndex((h) => h.includes('phone') || h.includes('mobile'));
        const addrIdx = headers.findIndex((h) => h.includes('addr'));
        const dateIdx = headers.findIndex((h) => h.includes('date') || h.includes('join'));

        if (nameIdx === -1) {
          setDetected({
            fileName: file.name,
            sizeBytes: file.size,
            kind: 'unknown',
            headline: 'Missing "name" column in CSV',
            suggestion: `Found columns: ${rawHeaders.join(', ')}. Rename one column to "name" so we can import your customers.`,
            detectedColumns: rawHeaders,
          });
          return;
        }

        const rows: CustomerImportRow[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const name = (cols[nameIdx] || '').trim();
          if (!name) continue;
          rows.push({
            name,
            phone: phoneIdx >= 0 ? (cols[phoneIdx] || '').trim() : '',
            address: addrIdx >= 0 ? (cols[addrIdx] || '').trim() : '',
            joined_date: dateIdx >= 0 && cols[dateIdx] ? cols[dateIdx].slice(0, 10) : todayStr(),
          });
        }

        const matchedCols = [
          'name',
          phoneIdx >= 0 ? 'phone' : null,
          addrIdx >= 0 ? 'address' : null,
          dateIdx >= 0 ? 'joined_date' : null,
        ].filter(Boolean) as string[];

        setDetected({
          fileName: file.name,
          sizeBytes: file.size,
          kind: rows.length > 0 ? 'customers' : 'unknown',
          headline: `Customer CSV detected (${rows.length} valid rows)`,
          suggestion:
            addIntent === 'backup'
              ? `You chose Full Backup, but this is a CSV customer spreadsheet. We suggest importing these ${rows.length} customers.`
              : `Matched columns: ${matchedCols.join(', ')}. Ready to bulk-add ${rows.length} customers.`,
          warning:
            phoneIdx === -1
              ? 'No phone column was detected — customers will still import and you can add phone numbers later.'
              : undefined,
          customerRows: rows,
          detectedColumns: matchedCols,
        });
      } catch {
        setDetected({
          fileName: file.name,
          sizeBytes: file.size,
          kind: 'unknown',
          headline: 'Could not read CSV file',
          suggestion: 'Save the spreadsheet as standard UTF-8 CSV and try again.',
        });
      }
      return;
    }

    setDetected({
      fileName: file.name,
      sizeBytes: file.size,
      kind: 'unknown',
      headline: 'Unsupported file type',
      suggestion: 'Choose a .json backup, a .csv/.json customer list, or a PNG/JPG/WebP shop logo.',
    });
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void inspectSelectedFile(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void inspectSelectedFile(file);
  }

  async function applyDetectedBackup() {
    if (!detected?.backupPayload) return;
    const ok = await confirmAction({
      title: 'Restore full backup',
      message: `Insert records from "${detected.fileName}" into your database?`,
      confirmLabel: 'Restore backup',
    });
    if (!ok) return;
    setApplyingImport(true);
    try {
      const res = await api.post<{ ok: boolean; warnings: string[] }>('/api/restore', detected.backupPayload);
      await refreshSettings();
      if (res.warnings?.length) {
        toast(`Restored with ${res.warnings.length} warnings`, 'info');
      } else {
        toast('Backup restored successfully', 'success');
      }
      setDetected(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restore failed', 'error');
    } finally {
      setApplyingImport(false);
    }
  }

  async function applyDetectedCustomers() {
    if (!detected?.customerRows?.length) return;
    const ok = await confirmAction({
      title: 'Import customers',
      message: `Add ${detected.customerRows.length} customers from "${detected.fileName}"?`,
      confirmLabel: `Import ${detected.customerRows.length}`,
    });
    if (!ok) return;
    setApplyingImport(true);
    try {
      const res = await api.post<{ importedCount: number }>('/api/import/customers', {
        customers: detected.customerRows,
      });
      toast(`Imported ${res.importedCount} customers`, 'success');
      setDetected(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setApplyingImport(false);
    }
  }

  function applyDetectedLogo() {
    if (!detected?.logoDataUrl) return;
    setLogo(detected.logoDataUrl);
    setDetected(null);
    toast('Logo applied — click Save Changes to keep it', 'info');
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

  async function downloadSeasonPack() {
    const season = seasons.find((s) => s.id === exportSeasonId);
    if (!season) {
      toast('Select a season first', 'info');
      return;
    }
    setExportingSeason(true);
    try {
      const payload = await api.get<FullBackupPayload>('/api/backup');
      const result = await downloadSeasonBackupAndReport(payload, season);
      toast(
        `Downloaded ${season.name}: JSON + PDF (${result.invoiceCount} sales, ${result.purchaseCount} purchases)`,
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Season export failed', 'error');
    } finally {
      setExportingSeason(false);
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

  const intentOptions: {
    id: AddIntent;
    title: string;
    detail: string;
    accept: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }[] = [
    {
      id: 'backup',
      title: 'Full Backup',
      detail: 'JSON file',
      accept: '.json,.csv,image/*',
      icon: FileJson,
    },
    {
      id: 'customers',
      title: 'Customers',
      detail: 'CSV or JSON',
      accept: '.csv,.json,image/*',
      icon: Users,
    },
    {
      id: 'logo',
      title: 'Shop Logo',
      detail: 'PNG or JPG',
      accept: 'image/*,.json,.csv',
      icon: ImagePlus,
    },
  ];

  const activeIntent = intentOptions.find((o) => o.id === addIntent)!;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="My Shop"
        subtitle="Store identity, 58mm receipt branding, smart import, and backups"
        actions={
          <button
            type="button"
            role="switch"
            aria-checked={theme === 'dark'}
            aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              toggleTheme({
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              });
            }}
            className="inline-flex items-center gap-2 h-8 px-2.5 rounded-lg bg-white dark:bg-[#132019] border border-emerald-950/12 dark:border-emerald-800/55 hover:border-emerald-500/60 dark:hover:border-emerald-400/60 hover:shadow-[0_0_0_3px_rgba(16,185,129,0.14)] active:scale-95 cursor-pointer transition-all duration-200 whitespace-nowrap shrink-0"
          >
            <img
              key={theme}
              src={
                theme === 'dark'
                  ? './assets/aistudio/moon_for_dark_mode_26aa4ac7.png'
                  : './assets/aistudio/sun_for_light_mode_9f79c075.png'
              }
              alt=""
              draggable={false}
              className="w-3.5 h-3.5 object-contain kb-theme-icon-pop"
            />
            <span className="text-xs font-medium text-slate-700 dark:text-neutral-200 transition-colors duration-200">
              {theme === 'dark' ? 'Dark' : 'Light'}
            </span>
          </button>
        }
      />

      {/* Keyboard Shortcuts indicator & quick trigger */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50/75 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/45">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 border border-emerald-200/70 dark:border-emerald-700/40 flex items-center justify-center shrink-0">
            <Keyboard className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-[13px] font-medium text-slate-800 dark:text-neutral-100 leading-snug">
              <kbd className="inline-flex items-center justify-center min-w-[1.35rem] h-5 px-1.5 mr-1 rounded bg-white dark:bg-[#0f1813] border border-emerald-300/90 dark:border-emerald-600/60 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 shadow-[0_1px_0_rgba(16,185,129,0.2)]">
                ?
              </kbd>
              {' — Show a clean Keyboard Shortcuts Cheat Sheet popup anytime'}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-neutral-400 mt-0.5 leading-snug">
              Full Shop Mode is active: use keyboard shortcuts across billing, navigation, and lists while keeping full mouse control.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('kb:open-shortcuts'))}
          className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-white dark:bg-[#132019] border border-emerald-300/80 dark:border-emerald-700/55 hover:border-emerald-500 dark:hover:border-emerald-400 text-xs font-medium text-emerald-800 dark:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <span>View Shortcuts</span>
          <kbd className="inline-flex items-center justify-center min-w-[1.15rem] h-4 px-1 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-700/50 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
            ?
          </kbd>
        </button>
      </div>

      {/* Smart setup suggestions (only shown when real fields are missing) */}
      {setupSuggestions.length > 0 && (
        <Card className="py-3.5 px-4 flex flex-col gap-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
            <Lightbulb className="w-3.5 h-3.5 shrink-0" />
            <span>Suggested for better bills</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-neutral-800">
            {setupSuggestions.map((s) => (
              <div
                key={s.actionLabel}
                className="py-2 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-neutral-300"
              >
                <span>{s.title}</span>
                <button
                  type="button"
                  onClick={s.onClick}
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
                >
                  {s.actionLabel}
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Shop Identity & Branding Form */}
        <Card className="lg:col-span-7 p-0 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-neutral-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Store className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100 truncate">
                  Shop Profile & Branding
                </h2>
                <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                  Shown on invoices, WhatsApp bills, and 58mm thermal receipts
                </p>
              </div>
            </div>
            {hasUnsavedChanges && (
              <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                Unsaved changes
              </span>
            )}
          </div>

          <form onSubmit={(e) => void saveSettings(e)} className="divide-y divide-slate-100 dark:divide-neutral-800">
            {/* Section 1: Business Identity */}
            <div className="p-5 flex flex-col gap-3.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-neutral-400">
                Business identity
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <Label>Shop Name *</Label>
                  <Input
                    required
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="Krishi Bandhu"
                  />
                </div>
                <div>
                  <Label>Owner Name *</Label>
                  <Input
                    required
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Owner full name"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label>Shop Address</Label>
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Village / street, town, district, PIN"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Contact & Payments */}
            <div className="p-5 flex flex-col gap-3.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-neutral-400">
                Contact, license & UPI payments
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <Label>Phone</Label>
                  <Input
                    ref={phoneInputRef}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label>Email</Label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="shop@example.com"
                  />
                </div>
                <div>
                  <Label>License Number</Label>
                  <Input
                    value={license}
                    onChange={(e) => setLicense(e.target.value)}
                    placeholder="Fertilizer / seed license #"
                    className="font-mono"
                  />
                </div>
                <div>
                  <Label>UPI ID (for QR payments)</Label>
                  <Input
                    ref={upiInputRef}
                    value={upi}
                    onChange={(e) => setUpi(e.target.value)}
                    placeholder="name@upi"
                    className="font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Logo & Live 58mm Header Preview */}
            <div className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
              <div className="sm:col-span-7 flex flex-col gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-500 dark:text-neutral-400">
                    Shop logo
                  </div>
                  <p className="text-xs text-slate-500 dark:text-neutral-400 mt-1 leading-relaxed">
                    Use a clear, dark logo on a white or transparent background for sharp 58mm Bluetooth thermal printing.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-800 dark:text-neutral-100 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    {logo ? 'Change Logo' : 'Upload Logo'}
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleLogoUpload}
                    />
                  </label>
                  {logo && (
                    <Button variant="ghost" size="sm" onClick={() => setLogo('')}>
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </Button>
                  )}
                </div>
              </div>

              {/* Miniature 58mm thermal header preview */}
              <div className="sm:col-span-5 flex justify-center sm:justify-end">
                <div className="w-full max-w-[208px] bg-white text-black rounded-lg border border-slate-200 dark:border-neutral-700 px-3 py-3 text-center font-mono leading-snug">
                  {logo ? (
                    <img
                      src={logo}
                      alt="58mm receipt logo preview"
                      referrerPolicy="no-referrer"
                      className="h-10 mx-auto mb-1.5 object-contain grayscale contrast-125"
                    />
                  ) : (
                    <div className="h-8 flex items-center justify-center text-[10px] text-slate-400 mb-1">
                      No logo set
                    </div>
                  )}
                  <div className="text-[11px] font-bold truncate">
                    {shopName || 'Shop Name'}
                  </div>
                  {ownerName && <div className="text-[9px] truncate">{ownerName}</div>}
                  {address && <div className="text-[8.5px] leading-tight mt-0.5 line-clamp-2">{address}</div>}
                  {phone && <div className="text-[8.5px] mt-0.5 tabular-nums">Ph: {phone}</div>}
                  {license && <div className="text-[8.5px]">Lic: {license}</div>}
                  <div className="border-t border-dashed border-black/70 mt-2 pt-1 text-[8px] text-slate-600">
                    58mm receipt header preview
                  </div>
                </div>
              </div>
            </div>

            {/* Save Footer */}
            <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-neutral-900/60 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-neutral-400">
                {hasUnsavedChanges ? 'Click Save Changes to update receipts.' : 'All shop details are saved.'}
              </span>
              <Button type="submit" disabled={saving || !hasUnsavedChanges}>
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </Card>

        {/* Right: Smart Import, Guided Add & Backups */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <Card className="p-0 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-neutral-800">
              <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100">
                What are you adding?
              </h2>
              <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                Pick a type below — or drop any file and we will detect and suggest the right action.
              </p>
            </div>

            <div className="p-5 flex flex-col gap-4">
              {/* Interactive intent selector */}
              <div
                className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-neutral-800/80 rounded-xl"
                role="tablist"
                aria-label="What are you adding"
              >
                {intentOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = addIntent === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setAddIntent(opt.id)}
                      className={`flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-lg text-center cursor-pointer transition-all duration-150 ${
                        active
                          ? 'bg-white dark:bg-neutral-950 text-emerald-800 dark:text-emerald-400 font-semibold shadow-xs'
                          : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" strokeWidth={active ? 2.2 : 1.8} />
                      <span className="text-[11px] leading-tight whitespace-nowrap">{opt.title}</span>
                      <span className="text-[10px] font-normal opacity-75 whitespace-nowrap">
                        {opt.detail}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`rounded-xl border border-dashed px-4 py-6 text-center cursor-pointer transition-colors ${
                  dragging
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/25'
                    : 'border-slate-300 dark:border-neutral-700 hover:border-emerald-600/70 dark:hover:border-emerald-500/60 hover:bg-slate-50/70 dark:hover:bg-neutral-800/40'
                }`}
              >
                <Upload className="w-5 h-5 mx-auto text-emerald-700 dark:text-emerald-400 mb-2" />
                <div className="text-sm font-medium text-slate-800 dark:text-neutral-100">
                  Choose {activeIntent.title.toLowerCase()} file or drag it here
                </div>
                <div className="text-xs text-slate-500 dark:text-neutral-400 mt-1">
                  {addIntent === 'backup' && 'Full Krishi Bandhu .json export (auto-detects customers CSV too)'}
                  {addIntent === 'customers' && 'Columns: name, phone, address, joined_date (.csv or .json)'}
                  {addIntent === 'logo' && 'High-contrast PNG or JPG under 500 KB recommended'}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={activeIntent.accept}
                  className="hidden"
                  onChange={handleFileChange}
                />
              </div>

              {/* Smart file inspection & suggestion result */}
              {detected && (
                <div className="pt-4 border-t border-slate-100 dark:border-neutral-800 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-neutral-100 truncate">
                        {detected.fileName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-neutral-400 tabular-nums mt-0.5">
                        {formatFileSize(detected.sizeBytes)} · {detected.headline}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetected(null)}
                      aria-label="Clear selected file"
                      className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-neutral-300 leading-relaxed">
                    {detected.suggestion}
                  </p>

                  {detected.warning && (
                    <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                      {detected.warning}
                    </p>
                  )}

                  {/* Backup table summary */}
                  {detected.kind === 'backup' && detected.backupCounts && (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 pt-2 border-t border-slate-100 dark:border-neutral-800 text-xs">
                      {detected.backupCounts.map((c) => (
                        <div key={c.label} className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-neutral-400">{c.label}</span>
                          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-neutral-100">
                            {c.count.toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Customer preview (first 5 rows) */}
                  {detected.kind === 'customers' && detected.customerRows && detected.customerRows.length > 0 && (
                    <div className="overflow-x-auto border-t border-slate-100 dark:border-neutral-800 pt-2">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-slate-500 dark:text-neutral-400 border-b border-slate-100 dark:border-neutral-800">
                            <th className="text-left py-1.5 pr-2 font-medium">Name</th>
                            <th className="text-left py-1.5 pr-2 font-medium">Phone</th>
                            <th className="text-right py-1.5 font-medium">Joined</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-neutral-800/70">
                          {detected.customerRows.slice(0, 5).map((r, i) => (
                            <tr key={i}>
                              <td className="py-1.5 pr-2 font-medium text-slate-900 dark:text-neutral-100 truncate max-w-[140px]">
                                {r.name}
                              </td>
                              <td className="py-1.5 pr-2 text-slate-500 dark:text-neutral-400 font-mono tabular-nums">
                                {r.phone || '-'}
                              </td>
                              <td className="py-1.5 text-right text-slate-500 dark:text-neutral-400 font-mono tabular-nums">
                                {r.joined_date}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {detected.customerRows.length > 5 && (
                        <div className="text-[11px] text-slate-400 dark:text-neutral-500 mt-1.5 tabular-nums">
                          + {detected.customerRows.length - 5} more rows
                        </div>
                      )}
                    </div>
                  )}

                  {/* Logo preview */}
                  {detected.kind === 'logo' && detected.logoDataUrl && (
                    <div className="flex items-center gap-3 pt-2 border-t border-slate-100 dark:border-neutral-800">
                      <img
                        src={detected.logoDataUrl}
                        alt="Detected logo"
                        referrerPolicy="no-referrer"
                        className="h-14 w-14 object-contain rounded-lg bg-white border border-slate-200 dark:border-neutral-700 p-1"
                      />
                      <span className="text-xs text-slate-500 dark:text-neutral-400">
                        {detected.logoDimensions || 'Ready to apply'}
                      </span>
                    </div>
                  )}

                  {/* Suggested actions */}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {detected.kind === 'backup' && (
                      <Button
                        size="sm"
                        disabled={applyingImport}
                        onClick={() => void applyDetectedBackup()}
                      >
                        {applyingImport ? 'Restoring...' : 'Restore Full Backup'}
                      </Button>
                    )}
                    {detected.customerRows && detected.customerRows.length > 0 && (
                      <Button
                        size="sm"
                        variant={detected.kind === 'customers' ? 'primary' : 'secondary'}
                        disabled={applyingImport}
                        onClick={() => void applyDetectedCustomers()}
                      >
                        {applyingImport
                          ? 'Importing...'
                          : `Import ${detected.customerRows.length} Customers`}
                      </Button>
                    )}
                    {detected.kind === 'logo' && detected.logoDataUrl && (
                      <Button size="sm" onClick={applyDetectedLogo}>
                        Use This Logo
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setDetected(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* Backup & Database Tools */}
          <Card className="p-0 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-neutral-800">
              <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-neutral-100">
                Backup & Database
              </h2>
              <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                Download a complete copy of your shop records, a season pack, or inspect the SQL schema.
              </p>
            </div>
            <div className="p-5 flex flex-col gap-4">
              {/* Season Backup & Report (1 click -> 2 files: JSON + PDF) */}
              <div className="flex flex-col gap-2.5 pb-4 border-b border-slate-100 dark:border-neutral-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-neutral-200">
                    Season Backup & Report
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                    2 files: JSON + PDF
                  </span>
                </div>
                {seasons.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    No seasons created yet. Start a season from the top bar to export season reports.
                  </p>
                ) : (
                  <>
                    <select
                      value={exportSeasonId}
                      onChange={(e) => setExportSeasonId(e.target.value)}
                      disabled={exportingSeason}
                      aria-label="Select season to export"
                      className="w-full h-9 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 text-xs text-slate-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                    >
                      {seasons.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {s.status === 'active' ? 'Active' : 'Ended'} ({fmtDate(s.started_at)}
                          {s.ended_at ? ` - ${fmtDate(s.ended_at)}` : ' - Now'})
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      disabled={exportingSeason || !exportSeasonId}
                      onClick={() => void downloadSeasonPack()}
                      className="w-full justify-center"
                    >
                      {exportingSeason ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Preparing JSON + PDF...
                        </>
                      ) : (
                        <>
                          <FileDown className="w-3.5 h-3.5" />
                          Download Season (JSON + PDF)
                        </>
                      )}
                    </Button>
                    <p className="text-[11px] text-slate-500 dark:text-neutral-400 leading-relaxed">
                      Exports a season-only .json backup and a full .pdf report with sales, purchases, expenses, returns, Season Due, and Overall Real Due.
                    </p>
                  </>
                )}
              </div>

              {/* Existing full backup & SQL schema actions */}
              <div className="flex flex-wrap gap-2.5">
                <Button variant="secondary" size="sm" onClick={() => void downloadBackup()}>
                  <Download className="w-3.5 h-3.5" />
                  Download Backup JSON
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void openSchema()}>
                  <Database className="w-3.5 h-3.5" />
                  View SQL Schema
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={schemaOpen}
        title="Supabase SQL Schema (supabase/schema.sql)"
        onClose={() => setSchemaOpen(false)}
        maxWidth="max-w-4xl"
      >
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
