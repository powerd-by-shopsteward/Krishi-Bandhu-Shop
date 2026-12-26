import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Sprout,
} from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import { api } from '../lib/api.ts';
import { LivingPaddyBackdrop } from '../components/ui/LivingPaddyBackdrop.tsx';
import { Button, Modal } from '../components/ui/Primitives.tsx';

export function LoginPage() {
  const { configured, login, settings, theme, toggleTheme, toast } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [error, setError] = useState('');
  const [errorSeq, setErrorSeq] = useState(0);

  const [schemaOpen, setSchemaOpen] = useState(false);
  const [schemaSql, setSchemaSql] = useState('');
  const [copied, setCopied] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Auto-focus email cleanly on desktop for keyboard-first sign in
    const timer = window.setTimeout(() => {
      emailRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && error && !schemaOpen) {
        setError('');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [error, schemaOpen]);

  function updateCapsLock(e: React.KeyboardEvent<HTMLInputElement>) {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || succeeded) return;
    setError('');
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      setSucceeded(true);
      toast('Signed in', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
      setErrorSeq((n) => n + 1);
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
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-[1.18fr_0.82fr] bg-[#f7faf6] dark:bg-[#09110d] transition-colors duration-200">
      {/* Desktop: Full-height Animated Living Paddy Field */}
      <LivingPaddyBackdrop
        shopName={settings.shop_name}
        logo={settings.logo}
        variant="panel"
      />

      {/* Mobile: Compact Animated Living Paddy Banner */}
      <div className="lg:hidden relative">
        <LivingPaddyBackdrop
          shopName={settings.shop_name}
          logo={settings.logo}
          variant="banner"
        />
      </div>

      {/* Right panel: Modern, focused sign-in workspace */}
      <main className="relative flex flex-col justify-between min-h-[calc(100vh-140px)] lg:min-h-screen px-6 py-7 sm:px-10 sm:py-8 lg:px-14 xl:px-16 overflow-x-clip">
        {/* Subtle emerald ambient glow on the form side */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-80 h-80 rounded-full bg-[radial-gradient(circle,rgba(16,185,129,0.09)_0%,transparent_70%)] dark:bg-[radial-gradient(circle,rgba(16,185,129,0.14)_0%,transparent_70%)]"
        />

        {/* Top bar: subtle theme toggle */}
        <div className="relative z-10 flex items-center justify-end">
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
            className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-white dark:bg-[#132019] border border-emerald-950/10 dark:border-emerald-800/50 hover:border-emerald-500/55 dark:hover:border-emerald-400/55 hover:shadow-[0_0_0_3px_rgba(16,185,129,0.12)] active:scale-95 cursor-pointer transition-all duration-200 whitespace-nowrap shrink-0"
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
            <span className="text-xs font-medium text-slate-700 dark:text-neutral-200">
              {theme === 'dark' ? 'Dark' : 'Light'}
            </span>
          </button>
        </div>

        {/* Centered form block */}
        <div className="relative z-10 w-full max-w-[400px] mx-auto my-auto py-8">
          <div className="kb-login-rise" style={{ animationDelay: '40ms' }}>
            <div className="hidden lg:inline-flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 mb-3">
              <Sprout className="w-4 h-4 shrink-0" />
              <span>Owner sign in</span>
            </div>
            <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-neutral-50 leading-tight">
              Welcome back
            </h1>
            <p className="text-sm text-slate-600 dark:text-neutral-400 mt-1.5">
              Sign in to manage <span className="font-medium text-slate-800 dark:text-neutral-200">{settings.shop_name}</span> ledger, billing, and stock.
            </p>
          </div>

          {!configured && (
            <div
              className="mt-6 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200/90 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 leading-relaxed kb-login-rise"
              style={{ animationDelay: '90ms' }}
            >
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
                className="mt-2.5 inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-100 underline underline-offset-2 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                View SQL schema
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-7 flex flex-col gap-4.5">
            <div className="kb-login-rise" style={{ animationDelay: '110ms' }}>
              <label
                htmlFor="login-email"
                className="block text-xs font-semibold text-slate-700 dark:text-neutral-200 mb-1.5"
              >
                Email
              </label>
              <input
                ref={emailRef}
                id="login-email"
                type="email"
                required
                autoComplete="username"
                placeholder="owner@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && email.trim() && !password) {
                    e.preventDefault();
                    passwordRef.current?.focus();
                  }
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-[#0f1813] border border-slate-200/90 dark:border-neutral-700/80 text-sm text-slate-900 dark:text-neutral-50 placeholder:text-slate-400 dark:placeholder:text-neutral-500 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-4 focus:ring-emerald-500/15"
              />
            </div>

            <div className="kb-login-rise" style={{ animationDelay: '170ms' }}>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-neutral-200"
                >
                  Password
                </label>
                {capsLockOn && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    Caps Lock is on
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  ref={passwordRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={updateCapsLock}
                  onKeyUp={updateCapsLock}
                  onBlur={() => setCapsLockOn(false)}
                  className="w-full h-11 pl-3.5 pr-11 rounded-xl bg-white dark:bg-[#0f1813] border border-slate-200/90 dark:border-neutral-700/80 text-sm text-slate-900 dark:text-neutral-50 placeholder:text-slate-400 dark:placeholder:text-neutral-500 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-4 focus:ring-emerald-500/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:text-neutral-500 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800/70 transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                key={errorSeq}
                role="alert"
                className="flex items-start gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200/90 dark:border-red-900/60 rounded-xl px-3.5 py-2.5 kb-shake"
              >
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            <div className="kb-login-rise pt-1" style={{ animationDelay: '230ms' }}>
              <button
                type="submit"
                disabled={submitting || succeeded}
                className={`group kb-btn-sheen w-full h-11 px-5 rounded-xl font-medium text-sm text-white inline-flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/30 disabled:cursor-not-allowed ${
                  succeeded
                    ? 'bg-emerald-600 shadow-lg shadow-emerald-600/25'
                    : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 shadow-[0_8px_20px_-6px_rgba(4,120,87,0.55)] active:scale-[0.985]'
                }`}
              >
                {succeeded ? (
                  <>
                    <Check className="w-4 h-4 kb-check-pop" />
                    <span>Signed in</span>
                  </>
                ) : submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign in</span>
                    <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                  </>
                )}
              </button>
            </div>
          </form>

          <p
            className="mt-5 text-[11px] text-slate-500 dark:text-neutral-500 text-center kb-login-rise"
            style={{ animationDelay: '280ms' }}
          >
            Press{' '}
            <kbd className="inline-flex items-center justify-center h-4 px-1.5 mx-0.5 rounded bg-white dark:bg-[#132019] border border-slate-200 dark:border-neutral-700 font-mono text-[10px] font-medium text-slate-600 dark:text-neutral-300">
              Enter
            </kbd>{' '}
            to sign in faster
          </p>
        </div>

        {/* Bottom quiet footer */}
        <footer
          className="relative z-10 w-full max-w-[400px] mx-auto pt-4 border-t border-slate-200/75 dark:border-neutral-800/80 flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-neutral-400 kb-login-rise"
          style={{ animationDelay: '320ms' }}
        >
          <span>Only the shop owner can sign in</span>
          <button
            type="button"
            onClick={() => void openSchema()}
            className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium hover:underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Database schema</span>
          </button>
        </footer>
      </main>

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
