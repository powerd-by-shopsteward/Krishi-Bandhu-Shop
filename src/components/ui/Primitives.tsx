import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, X, Printer, FileDown, Plus, LayoutGrid, List } from 'lucide-react';
import { todayStr } from '../../shared/formatters.ts';
import { useApp } from '../../context/AppContext.tsx';
import { GlobalSearchBar } from './GlobalSearch.tsx';
import { HeaderSeasonSwitcher, HeaderUndoButton } from './SeasonControls.tsx';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const BTN_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500 border border-transparent',
  secondary:
    'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 dark:border-slate-600',
  ghost:
    'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-transparent dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200',
  danger:
    'bg-red-600 hover:bg-red-700 text-white border border-transparent dark:bg-red-600 dark:hover:bg-red-500',
  gold:
    'bg-amber-600 hover:bg-amber-700 text-white border border-transparent dark:bg-amber-600 dark:hover:bg-amber-500',
};

const BTN_SIZES: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1.5 text-xs rounded-lg gap-1.5 min-h-[32px]',
  md: 'px-4 py-2 text-sm rounded-lg gap-2 min-h-[40px]',
};

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 active:scale-[0.98] ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
      {...rest}
    />
  );
}

export function Card({
  children,
  className = '',
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`bg-white dark:bg-[#141414] border border-emerald-950/8 dark:border-neutral-800 rounded-2xl p-4 sm:p-5 shadow-[0_1px_2px_rgba(6,78,59,0.04)] dark:shadow-none ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  darkValueClass = 'dark:text-neutral-100',
  darkIconClass = 'dark:bg-emerald-500/15 dark:text-emerald-400',
  size = 'md',
  onClick,
  className = '',
  aside,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  darkValueClass?: string;
  darkIconClass?: string;
  size?: 'md' | 'lg';
  onClick?: () => void;
  className?: string;
  aside?: React.ReactNode;
}) {
  const baseClass = `group relative overflow-hidden text-left bg-gradient-to-br from-[#043d2e] via-[#085540] to-[#238767] dark:from-[#141414] dark:via-[#141414] dark:to-[#141414] border border-emerald-700/35 dark:border-neutral-800 hover:border-emerald-500/60 dark:hover:border-neutral-700 rounded-2xl shadow-[0_10px_24px_-14px_rgba(6,78,59,0.55)] hover:shadow-[0_16px_30px_-14px_rgba(6,78,59,0.65)] dark:shadow-none hover:-translate-y-0.5 transition-all duration-150 flex flex-col justify-between ${
    size === 'lg' ? 'p-5 sm:p-6' : 'p-4'
  } ${onClick ? 'cursor-pointer' : ''} ${className}`;

  const content = (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-white/10 blur-2xl dark:hidden"
      />
      <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 h-full">
        <div className="min-w-0 flex-1 flex flex-col justify-between h-full">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs font-medium text-emerald-100/90 dark:text-neutral-400 leading-snug">
              {label}
            </div>
            {Icon && !aside && (
              <span
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 backdrop-blur-sm bg-white/15 text-white transition-transform duration-150 group-hover:scale-110 ${darkIconClass}`}
              >
                <Icon className="w-4 h-4" strokeWidth={2.2} />
              </span>
            )}
          </div>
          <div
            className={`font-mono tabular-nums font-bold tracking-tight text-white ${darkValueClass} ${
              size === 'lg' ? 'text-2xl sm:text-3xl mt-1.5' : 'text-xl sm:text-[22px] mt-2.5'
            }`}
          >
            {value}
          </div>
          {sub && (
            <div className="text-[11px] sm:text-xs text-emerald-100/75 dark:text-neutral-400 mt-1.5 flex items-center justify-between gap-1">
              <span className="truncate">{sub}</span>
              {onClick && (
                <ChevronRight className="w-3.5 h-3.5 opacity-0 -translate-x-1 group-hover:opacity-85 group-hover:translate-x-0 transition-all shrink-0 text-white dark:text-neutral-300" />
              )}
            </div>
          )}
        </div>
        {aside && <div className="relative shrink-0">{aside}</div>}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
}

export function Label({
  children,
  className = '',
  ...rest
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={`block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1 ${className}`}
      {...rest}
    >
      {children}
    </label>
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className = '', ...rest }, ref) => (
  <input
    ref={ref}
    className={`w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 disabled:opacity-60 min-h-[40px] ${className}`}
    {...rest}
  />
));
Input.displayName = 'Input';

export function Select({
  className = '',
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 min-h-[40px] ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  const { calcOpen, setCalcOpen } = useApp();
  const isNewInvoicePage =
    typeof window !== 'undefined' && window.location.hash.startsWith('#/invoice/new');

  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          {title}
        </h1>
        {subtitle && (
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
        )}
      </div>
      <div className="flex items-center gap-2 flex-wrap shrink-0">
        <HeaderSeasonSwitcher />
        <HeaderUndoButton />
        <GlobalSearchBar />
        <Button
          variant={calcOpen ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => setCalcOpen((prev) => !prev)}
          title="Calculator (Alt+C)"
          aria-label="Calculator (Alt+C)"
          className="hidden md:inline-flex !w-8 !h-8 !p-0"
        >
          <img
            src="./assets/aistudio/calculator_84dc6266.png"
            alt=""
            draggable={false}
            className="w-4 h-4 object-contain shrink-0"
          />
        </Button>
        {actions}
        {!isNewInvoicePage && (
          <Button
            size="sm"
            variant="primary"
            title="New Invoice (Ctrl+I)"
            onClick={() => {
              window.location.hash = '#/invoice/new';
            }}
            className="hidden md:inline-flex !bg-orange-600 hover:!bg-orange-700 !text-white dark:!bg-orange-500 dark:hover:!bg-orange-400 shadow-sm focus-visible:!outline-orange-600"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Invoice</span>
            <span className="hidden lg:inline text-[10px] font-normal opacity-80 ml-0.5">
              Ctrl+I
            </span>
          </Button>
        )}
      </div>
    </div>
  );
}

export function ReportActions({
  onPrint,
  onPdf,
}: {
  onPrint: () => void;
  onPdf: () => void;
}) {
  return (
    <>
      <Button variant="secondary" size="sm" onClick={onPrint}>
        <Printer className="w-3.5 h-3.5" />
        Print
      </Button>
      <Button variant="primary" size="sm" onClick={onPdf}>
        <FileDown className="w-3.5 h-3.5" />
        PDF
      </Button>
    </>
  );
}

export type ViewMode = 'grid' | 'list';

export function useViewMode(storageKey: string, defaultMode: ViewMode = 'list'): [ViewMode, (mode: ViewMode) => void] {
  const [mode, setModeState] = useState<ViewMode>(() => {
    if (typeof window === 'undefined') return defaultMode;
    try {
      const saved = window.localStorage.getItem(`kb_view_${storageKey}`);
      return saved === 'grid' || saved === 'list' ? saved : defaultMode;
    } catch {
      return defaultMode;
    }
  });

  const setMode = useCallback(
    (next: ViewMode) => {
      setModeState(next);
      try {
        window.localStorage.setItem(`kb_view_${storageKey}`, next);
      } catch {
        // ignore storage errors
      }
    },
    [storageKey]
  );

  return [mode, setMode];
}

export function ViewToggle({
  value,
  onChange,
}: {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}) {
  return (
    <div
      className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-neutral-800/90 border border-slate-200/80 dark:border-neutral-700/80 shrink-0"
      role="group"
      aria-label="View layout"
    >
      <button
        type="button"
        onClick={() => onChange('list')}
        title="List view"
        aria-label="List view"
        aria-pressed={value === 'list'}
        className={`inline-flex items-center justify-center w-7 h-7 rounded-md transition-all cursor-pointer ${
          value === 'list'
            ? 'bg-white dark:bg-neutral-950 text-emerald-700 dark:text-emerald-400 shadow-xs'
            : 'text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
        }`}
      >
        <List className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onChange('grid')}
        title="Grid view"
        aria-label="Grid view"
        aria-pressed={value === 'grid'}
        className={`inline-flex items-center justify-center w-7 h-7 rounded-md transition-all cursor-pointer ${
          value === 'grid'
            ? 'bg-white dark:bg-neutral-950 text-emerald-700 dark:text-emerald-400 shadow-xs'
            : 'text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-neutral-200'
        }`}
      >
        <LayoutGrid className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-10 px-4 text-center">
      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">{title}</p>
      {description && (
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{description}</p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`kb-skeleton rounded-lg ${className}`} aria-hidden="true" />;
}

export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-label="Loading dashboard">
      {/* Header skeleton */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-56" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-18" />
          <Skeleton className="h-8 w-18" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>

      {/* 4 KPI cards skeleton */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-2.5"
          >
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>

      {/* Chart + Parties skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex justify-between">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3.5 w-20" />
          </div>
          <Skeleton className="h-60 w-full rounded-xl" />
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-3 w-32" />
              </div>
              <Skeleton className="h-7 w-10" />
            </div>
          ))}
        </div>
      </div>

      {/* Low stock table skeleton */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex justify-between mb-1">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3.5 w-28" />
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex flex-col gap-3 py-4" role="status" aria-label={label}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-2"
          >
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-6 w-24" />
          </div>
        ))}
      </div>
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-2.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  maxWidth = 'max-w-2xl',
  children,
}: {
  open: boolean;
  title?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`w-full ${maxWidth} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 shadow-xl my-4 sm:my-0 max-h-[90vh] overflow-y-auto`}
      >
        {title && (
          <div className="flex items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function DateTimeFields({
  date,
  time,
  onDateChange,
  onTimeChange,
  dateLabel = 'Date',
}: {
  date: string;
  time: string;
  onDateChange: (val: string) => void;
  onTimeChange: (val: string) => void;
  dateLabel?: string;
}) {
  const max = todayStr();
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <Label>{dateLabel} *</Label>
        <Input
          type="date"
          required
          max={max}
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
        />
      </div>
      <div>
        <Label>Time (optional)</Label>
        <Input type="time" value={time} onChange={(e) => onTimeChange(e.target.value)} />
      </div>
    </div>
  );
}

export function ToastContainer() {
  const { toasts, dismissToast } = useApp();
  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-16 sm:bottom-5 right-4 z-[80] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] sm:w-auto">
      {toasts.map((t) => {
        const tone =
          t.kind === 'success'
            ? 'bg-emerald-700 text-white'
            : t.kind === 'error'
              ? 'bg-red-600 text-white'
              : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900';
        return (
          <div
            key={t.id}
            className={`px-4 py-2.5 rounded-lg text-sm shadow-lg flex items-center justify-between gap-3 ${tone}`}
            role="status"
          >
            <span>{t.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss"
              className="opacity-75 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmDialog() {
  const { confirmState, resolveConfirm } = useApp();
  if (!confirmState) return null;
  return (
    <Modal
      open
      title={confirmState.title || 'Confirm'}
      onClose={() => resolveConfirm(false)}
      maxWidth="max-w-md"
    >
      <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed mb-5">
        {confirmState.message}
      </p>
      <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
        <Button variant="ghost" onClick={() => resolveConfirm(false)}>
          Cancel
        </Button>
        <Button
          variant={confirmState.destructive ? 'danger' : 'primary'}
          onClick={() => resolveConfirm(true)}
        >
          {confirmState.confirmLabel || (confirmState.destructive ? 'Delete' : 'Confirm')}
        </Button>
      </div>
    </Modal>
  );
}

export const PAGE_SIZE = 30;

export function useVisibleCount(resetKey: string | number, initial = PAGE_SIZE) {
  const [visibleCount, setVisibleCount] = useState(initial);

  useEffect(() => {
    setVisibleCount(initial);
  }, [resetKey, initial]);

  const loadMore = useCallback(() => {
    setVisibleCount((prev) => prev + initial);
  }, [initial]);

  return { visibleCount, loadMore };
}

export function LoadMoreBar({
  shown,
  total,
  step = PAGE_SIZE,
  label = 'items',
  onLoadMore,
}: {
  shown: number;
  total: number;
  step?: number;
  label?: string;
  onLoadMore: () => void;
}) {
  if (total <= 0) return null;
  const remaining = Math.max(0, total - shown);
  const nextBatch = Math.min(step, remaining);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 px-4 py-3 border-t border-slate-100 dark:border-neutral-800 text-xs text-slate-500 dark:text-neutral-400">
      <span className="tabular-nums">
        Showing <strong className="font-semibold text-slate-800 dark:text-neutral-200">{Math.min(shown, total)}</strong> of{' '}
        <strong className="font-semibold text-slate-800 dark:text-neutral-200">{total}</strong> {label}
      </span>
      {remaining > 0 && (
        <Button variant="secondary" size="sm" onClick={onLoadMore}>
          Load {nextBatch} more
        </Button>
      )}
    </div>
  );
}

