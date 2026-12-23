import React, { useState } from 'react';
import { Database, Copy, Check, Download, Wheat } from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import { api } from '../lib/api.ts';
import { Button, Card, Input, Label, Modal } from '../components/ui/Primitives.tsx';

export function LoginPage() {
  const { configured, login, settings, toast } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [schemaOpen, setSchemaOpen] = useState(false);
  const [schemaSql, setSchemaSql] = useState('');
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      toast('Signed in', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  }

  async function openSchema() {
    setSchemaOpen(true);
    if (!schemaSql) {
      try {
        const sql = await api.get<string>('/api/schema');
        setSchemaSql(sql);
      } catch {
        setSchemaSql('-- Unable to load supabase/schema.sql');
      }
    }
  }

  async function copySchema() {
    try {
      await navigator.clipboard.writeText(schemaSql);
      setCopied(true);
      toast('SQL schema copied', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('Could not copy automatically', 'error');
    }
  }

  function downloadSchema() {
    const blob = new Blob([schemaSql], { type: 'text/sql' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'krishi-bandhu-schema.sql';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
      <div className="w-full max-w-md flex flex-col gap-4">
        <Card className="p-6 sm:p-8">
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-12 h-12 rounded-xl bg-emerald-700 text-white flex items-center justify-center mb-3">
              <Wheat className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {settings.shop_name}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Shop Manager · Owner sign in
            </p>
          </div>

          {!configured && (
            <div className="mb-5 p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <p className="font-semibold mb-1">Supabase is not configured yet</p>
              <p className="text-amber-800 dark:text-amber-300">
                Add your{' '}
                <code className="font-mono">
                  {import.meta.env.VITE_STATIC_BUILD === 'true' ? 'VITE_SUPABASE_URL' : 'SUPABASE_URL'}
                </code>{' '}
                and{' '}
                <code className="font-mono">
                  {import.meta.env.VITE_STATIC_BUILD === 'true'
                    ? 'VITE_SUPABASE_ANON_KEY'
                    : 'SUPABASE_ANON_KEY'}
                </code>{' '}
                {import.meta.env.VITE_STATIC_BUILD === 'true'
                  ? 'in GitHub → Settings → Secrets and variables → Actions, then re-run the Pages workflow.'
                  : 'environment variables, run the SQL schema in Supabase, and add your owner email + password under Supabase Auth → Users.'}
              </p>
              <button
                type="button"
                onClick={() => void openSchema()}
                className="mt-2 inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-100 underline underline-offset-2 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                View SQL schema
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
            <div>
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
                type="email"
                required
                autoComplete="username"
                placeholder="owner@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="login-password">Password</Label>
              <Input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <Button type="submit" disabled={submitting} className="w-full mt-1">
              {submitting ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Only the shop owner can sign in</span>
            <button
              type="button"
              onClick={() => void openSchema()}
              className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
            >
              Database schema
            </button>
          </div>
        </Card>
      </div>

      <Modal
        open={schemaOpen}
        title="Supabase SQL Schema"
        onClose={() => setSchemaOpen(false)}
        maxWidth="max-w-3xl"
      >
        <p className="text-xs text-slate-600 dark:text-slate-400 mb-3">
          Run this script in Supabase Dashboard → SQL Editor. It creates all 11 tables, indexes,
          customer balance triggers, RLS policies, and the public customer portal RPC.
        </p>
        <div className="flex gap-2 mb-3">
          <Button variant="primary" size="sm" onClick={() => void copySchema()}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy SQL'}
          </Button>
          <Button variant="secondary" size="sm" onClick={downloadSchema}>
            <Download className="w-3.5 h-3.5" />
            Download .sql
          </Button>
        </div>
        <pre className="bg-slate-950 text-slate-100 text-[11px] leading-relaxed p-4 rounded-lg overflow-auto max-h-[55vh] whitespace-pre">
          {schemaSql || 'Loading schema...'}
        </pre>
      </Modal>
    </div>
  );
}
