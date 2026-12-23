import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { todayStr } from '../shared/formatters.ts';
import { Button, Card, EmptyState, PageHeader } from '../components/ui/Primitives.tsx';

interface ImportCustomerRow {
  name: string;
  phone: string;
  address: string;
  joined_date: string;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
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

export function ImportPage() {
  const { toast } = useApp();
  const [rows, setRows] = useState<ImportCustomerRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed.customers || [];
        const mapped: ImportCustomerRow[] = list
          .filter((r: Record<string, unknown>) => r && r.name)
          .map((r: Record<string, unknown>) => ({
            name: String(r.name).trim(),
            phone: r.phone ? String(r.phone).trim() : '',
            address: r.address ? String(r.address).trim() : '',
            joined_date: r.joined_date ? String(r.joined_date).slice(0, 10) : todayStr(),
          }));
        setRows(mapped);
      } else {
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) {
          setRows([]);
          toast('CSV file appears empty', 'error');
          return;
        }
        const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
        const nameIdx = headers.findIndex((h) => h.includes('name'));
        const phoneIdx = headers.findIndex((h) => h.includes('phone') || h.includes('mobile'));
        const addrIdx = headers.findIndex((h) => h.includes('addr'));
        const dateIdx = headers.findIndex((h) => h.includes('date') || h.includes('join'));
        if (nameIdx === -1) {
          toast('CSV must contain a "name" column', 'error');
          return;
        }
        const mapped: ImportCustomerRow[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const name = (cols[nameIdx] || '').trim();
          if (!name) continue;
          mapped.push({
            name,
            phone: phoneIdx >= 0 ? (cols[phoneIdx] || '').trim() : '',
            address: addrIdx >= 0 ? (cols[addrIdx] || '').trim() : '',
            joined_date: dateIdx >= 0 && cols[dateIdx] ? cols[dateIdx].slice(0, 10) : todayStr(),
          });
        }
        setRows(mapped);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed parsing file', 'error');
      setRows([]);
    }
  }

  async function runImport() {
    if (!rows.length) return;
    setImporting(true);
    try {
      const res = await api.post<{ importedCount: number }>('/api/import/customers', {
        customers: rows,
      });
      toast(`Imported ${res.importedCount} customers`, 'success');
      setRows([]);
      setFileName('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Import Customers" subtitle="Upload a CSV or JSON file to bulk-add customers" />

      <Card className="flex flex-col gap-4">
        <div className="text-xs text-slate-600 dark:text-slate-400">
          Supported CSV columns: <span className="font-mono">name, phone, address, joined_date</span> (or JSON array of objects).
        </div>
        <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-8 cursor-pointer hover:border-emerald-600 transition-colors">
          <Upload className="w-6 h-6 text-slate-400 mb-2" />
          <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {fileName || 'Choose CSV or JSON file'}
          </span>
          <input type="file" accept=".csv,.json" className="hidden" onChange={(e) => void handleFileChange(e)} />
        </label>

        {rows.length > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{rows.length} valid rows ready to import</span>
              <Button disabled={importing} onClick={() => void runImport()}>
                {importing ? 'Importing...' : `Import ${rows.length} Customers`}
              </Button>
            </div>
            <div className="overflow-x-auto max-h-72 border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="text-left px-3 py-2">Name</th>
                    <th className="text-left px-3 py-2">Phone</th>
                    <th className="text-left px-3 py-2">Address</th>
                    <th className="text-left px-3 py-2">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.slice(0, 50).map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 font-medium">{r.name}</td>
                      <td className="px-3 py-2">{r.phone || '-'}</td>
                      <td className="px-3 py-2">{r.address || '-'}</td>
                      <td className="px-3 py-2 font-mono">{r.joined_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {rows.length === 0 && fileName && <EmptyState title="No valid rows found in file" />}
      </Card>
    </div>
  );
}
