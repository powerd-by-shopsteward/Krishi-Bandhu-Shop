import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  LayoutGrid,
  UsersRound,
  Boxes,
  Sprout,
  FileText,
  Truck,
  IndianRupee,
  RotateCcw,
  Wallet,
  BarChart3,
  TrendingUp,
  BadgePercent,
  HeartPulse,
  FileSpreadsheet,
  Store,
  Calculator,
  LogOut,
  Plus,
  Wheat,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useApp } from '../../context/AppContext.tsx';
import { translate } from '../../shared/constants.ts';
import { GlobalSearchBar, MobileGlobalSearchButton } from '../ui/GlobalSearch.tsx';
import { HeaderSeasonSwitcher, HeaderUndoButton, MobileSeasonButton } from '../ui/SeasonControls.tsx';

interface NavItem {
  href: string;
  key: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const NAV_SECTIONS: readonly { title: string; items: readonly NavItem[] }[] = [
  {
    title: 'Overview',
    items: [{ href: '#/', key: 'dashboard', icon: LayoutGrid }],
  },
  {
    title: 'Inventory & Billing',
    items: [
      { href: '#/customers', key: 'customers', icon: UsersRound },
      { href: '#/products', key: 'products', icon: Boxes },
      { href: '#/seeds', key: 'seeds', icon: Sprout },
      { href: '#/invoices', key: 'invoices', icon: FileText },
      { href: '#/suppliers', key: 'suppliers', icon: Truck },
      { href: '#/purchases', key: 'purchases', icon: IndianRupee },
      { href: '#/returns', key: 'returns', icon: RotateCcw },
    ],
  },
  {
    title: 'Finance & Reports',
    items: [
      { href: '#/expenses', key: 'expenses', icon: Wallet },
      { href: '#/analytics', key: 'analytics', icon: BarChart3 },
      { href: '#/pnl', key: 'profit', icon: TrendingUp },
      { href: '#/margin', key: 'margin', icon: BadgePercent },
      { href: '#/shop-health', key: 'health', icon: HeartPulse },
      { href: '#/reports', key: 'reports', icon: FileSpreadsheet },
    ],
  },
  {
    title: 'Shop',
    items: [
      { href: '#/myshop', key: 'myshop', icon: Store },
    ],
  },
];

const NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((section) => section.items);

export function BrandLogo({
  logo,
  size = 34,
  inverted = false,
}: {
  logo?: string;
  size?: number;
  inverted?: boolean;
}) {
  if (logo) {
    return (
      <img
        src={logo}
        alt="Shop logo"
        referrerPolicy="no-referrer"
        style={{ width: size, height: size }}
        className="object-contain rounded-lg shrink-0 bg-white/95 p-0.5"
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      className={`rounded-lg flex items-center justify-center shrink-0 ${
        inverted
          ? 'bg-white/15 text-emerald-100 ring-1 ring-white/20'
          : 'bg-emerald-700 text-white'
      }`}
    >
      <Wheat className="w-5 h-5" strokeWidth={2.2} />
    </div>
  );
}

function isRouteActive(currentHash: string, href: string): boolean {
  const clean = currentHash || '#/';
  if (href === '#/') return clean === '#/' || clean === '' || clean === '#';
  if (href === '#/customers' && clean.startsWith('#/customer/')) return true;
  if (href === '#/invoices' && clean.startsWith('#/invoice/')) return true;
  if (href === '#/suppliers' && clean.startsWith('#/supplier/')) return true;
  return clean === href || clean.startsWith(`${href}/`);
}

export function AppShell({
  currentHash,
  children,
}: {
  currentHash: string;
  children: React.ReactNode;
}) {
  const { settings, lang, calcOpen, setCalcOpen, logout, confirmAction } = useApp();
  const isNewInvoicePage = (currentHash || '').startsWith('#/invoice/new');

  async function handleLogout() {
    const first = await confirmAction({
      title: 'Sign out (1 of 2)',
      message: `Are you sure you want to sign out of ${settings.shop_name}?`,
      confirmLabel: 'Continue',
    });
    if (!first) return;
    const second = await confirmAction({
      title: 'Confirm sign out (2 of 2)',
      message: 'Please confirm again to log out now.',
      confirmLabel: 'Yes, Sign out',
      destructive: true,
    });
    if (!second) return;
    await logout();
  }
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kb_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('kb_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Map<string, HTMLAnchorElement>>(new Map());
  const hasMeasuredRef = useRef(false);
  const [indicator, setIndicator] = useState<{ top: number; height: number; visible: boolean; animate: boolean }>({
    top: 0,
    height: 36,
    visible: false,
    animate: false,
  });

  const routeKey = (currentHash || '#/').split('?')[0];
  const activeHref = NAV_ITEMS.find((item) => isRouteActive(currentHash, item.href))?.href || '';

  const updateIndicator = useCallback(() => {
    const navEl = navRef.current;
    const activeEl = activeHref ? itemRefs.current.get(activeHref) : undefined;
    if (!navEl || !activeEl) {
      setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const navRect = navEl.getBoundingClientRect();
    const elRect = activeEl.getBoundingClientRect();
    const top = Math.round(elRect.top - navRect.top + navEl.scrollTop);
    const height = Math.round(elRect.height);
    const animate = hasMeasuredRef.current;
    hasMeasuredRef.current = true;
    setIndicator({ top, height, visible: true, animate });
  }, [activeHref]);

  useLayoutEffect(() => {
    updateIndicator();
  }, [updateIndicator, collapsed]);

  useEffect(() => {
    window.addEventListener('resize', updateIndicator);
    return () => window.removeEventListener('resize', updateIndicator);
  }, [updateIndicator]);

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#eff5ec] dark:bg-[#09110d] text-slate-900 dark:text-neutral-100">
      {/* Subtle forest-emerald ambient glow behind dark mode content */}
      <div
        aria-hidden="true"
        className="hidden dark:block pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_60%_45%_at_85%_0%,rgba(16,185,129,0.08),transparent_70%),radial-gradient(ellipse_55%_45%_at_25%_100%,rgba(5,150,105,0.06),transparent_70%)]"
      />
      {/* Desktop Emerald-Gradient Collapsible Sidebar */}
      <aside
        className={`hidden md:flex md:flex-col md:shrink-0 md:sticky md:top-0 md:h-screen relative overflow-hidden bg-gradient-to-b from-[#043d2e] via-[#07503c] to-[#1b7a5c] dark:from-[#0f1713] dark:via-[#111613] dark:to-[#102119] text-emerald-50 border-r border-emerald-400/20 dark:border-emerald-900/50 shadow-[8px_0_28px_-14px_rgba(4,61,46,0.5)] dark:shadow-none transition-[width] duration-200 ease-out ${
          collapsed ? 'md:w-[74px]' : 'md:w-60'
        }`}
      >
        {/* Subtle ambient light glows matching KPI cards */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -left-12 w-48 h-48 rounded-full bg-emerald-300/15 blur-3xl dark:bg-emerald-500/10"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-20 -right-14 w-56 h-56 rounded-full bg-teal-200/15 blur-3xl dark:bg-emerald-400/8"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none inset-y-0 right-0 w-px absolute bg-gradient-to-b from-white/20 via-white/8 to-white/15 dark:from-emerald-400/20 dark:via-emerald-500/10 dark:to-emerald-400/15"
        />

        {/* Pinned Brand Header + Collapse Toggle */}
        <div
          className={`relative z-10 shrink-0 pt-4 pb-3 ${collapsed ? 'px-2' : 'px-3'}`}
        >
          <div
            className={`flex items-center ${
              collapsed ? 'flex-col gap-2.5 px-0' : 'justify-between gap-2 px-1'
            }`}
          >
            <a
              href="#/"
              title={settings.shop_name}
              className="flex items-center gap-2.5 min-w-0 group"
            >
              <BrandLogo logo={settings.logo} size={34} inverted />
              {!collapsed && (
                <span className="font-display text-sm font-bold text-white tracking-tight truncate group-hover:text-emerald-100 transition-colors">
                  {settings.shop_name}
                </span>
              )}
            </a>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/25 hover:scale-105 text-emerald-100 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-all duration-150"
            >
              {collapsed ? (
                <PanelLeftOpen className="w-4 h-4" strokeWidth={2} />
              ) : (
                <PanelLeftClose className="w-4 h-4" strokeWidth={2} />
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Navigation Links (grouped with subtle hairlines + sliding active pill) */}
        <nav
          ref={navRef}
          className={`relative z-10 flex-1 min-h-0 overflow-y-auto overflow-x-hidden sidebar-scroll flex flex-col gap-2.5 py-2 ${
            collapsed ? 'px-2' : 'px-3'
          }`}
          aria-label="Main navigation"
        >
          {/* Smoothly gliding active background pill */}
          <div
            aria-hidden="true"
            style={{
              transform: `translateY(${indicator.top}px)`,
              height: `${indicator.height}px`,
            }}
            className={`pointer-events-none absolute top-0 z-0 rounded-xl bg-gradient-to-r from-[#23906d] via-[#197a5b] to-[#116048] dark:from-emerald-700/60 dark:via-emerald-800/50 dark:to-emerald-900/40 ${
              collapsed ? 'left-2 right-2' : 'left-3 right-3'
            } ${indicator.visible ? 'opacity-100' : 'opacity-0'} ${
              indicator.animate
                ? 'transition-[transform,height,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
                : 'transition-opacity duration-150'
            }`}
          >
            {!collapsed && (
              <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-emerald-300 dark:bg-emerald-400" />
            )}
          </div>

          {NAV_SECTIONS.map((section, sectionIdx) => (
            <div
              key={section.title}
              className={`relative z-10 flex flex-col gap-0.5 ${
                sectionIdx > 0
                  ? 'pt-2.5 border-t border-white/[0.11] dark:border-white/[0.06]'
                  : ''
              }`}
            >
              {!collapsed && (
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-emerald-100/60 dark:text-emerald-200/45 select-none">
                  {section.title}
                </div>
              )}
              {section.items.map(({ href, key, icon: Icon }) => {
                const active = href === activeHref;
                const label = translate(lang, key);
                return (
                  <a
                    key={href}
                    ref={(el) => {
                      if (el) itemRefs.current.set(href, el);
                      else itemRefs.current.delete(href);
                    }}
                    href={href}
                    title={collapsed ? label : undefined}
                    aria-label={label}
                    className={`group relative flex items-center rounded-xl transition-colors duration-150 ease-out whitespace-nowrap ${
                      collapsed ? 'justify-center h-9 w-full' : 'gap-2.5 px-2.5 h-9'
                    } ${
                      active
                        ? 'text-white font-semibold dark:text-emerald-100'
                        : 'text-emerald-50/88 dark:text-neutral-300 hover:bg-white/10 dark:hover:bg-neutral-800/80 hover:text-white dark:hover:text-neutral-100'
                    }`}
                  >
                    <Icon
                      className={`w-[17px] h-[17px] shrink-0 transition-colors duration-150 ${
                        active
                          ? 'text-white dark:text-emerald-300'
                          : 'text-emerald-100/80 dark:text-neutral-400 group-hover:text-white dark:group-hover:text-emerald-300'
                      }`}
                      strokeWidth={active ? 2.2 : 1.85}
                    />
                    {!collapsed && <span className="truncate text-[13px]">{label}</span>}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Pinned Bottom Sign Out */}
        <div
          className={`relative z-10 shrink-0 py-3 border-t border-white/15 dark:border-neutral-800 ${
            collapsed ? 'px-2' : 'px-3'
          }`}
        >
          <button
            type="button"
            onClick={() => void handleLogout()}
            title={collapsed ? translate(lang, 'logout') : undefined}
            aria-label={translate(lang, 'logout')}
            className={`w-full flex items-center justify-center gap-2 rounded-xl text-xs font-medium text-emerald-100 dark:text-neutral-300 bg-white/10 dark:bg-neutral-900 hover:bg-red-600 hover:text-white dark:hover:bg-red-600/90 cursor-pointer transition-colors duration-150 ${
              collapsed ? 'p-2' : 'px-3 py-2.5'
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" strokeWidth={2} />
            {!collapsed && <span>{translate(lang, 'logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        {/* Mobile Header (compact: 52px tall, matching emerald gradient) */}
        <header className="md:hidden sticky top-0 z-30 h-13 px-3 bg-gradient-to-r from-[#043d2e] via-[#07503c] to-[#1b7a5c] dark:from-[#0f1713] dark:via-[#111613] dark:to-[#102119] text-white border-b border-emerald-400/20 dark:border-emerald-900/50 shadow-[0_6px_18px_-10px_rgba(4,61,46,0.55)] flex items-center justify-between gap-2">
          <a href="#/" className="flex items-center gap-2 min-w-0">
            <BrandLogo logo={settings.logo} size={28} inverted />
            <span className="font-display text-sm font-bold text-white truncate">
              {settings.shop_name}
            </span>
          </a>
          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href="#/invoice/new"
              aria-label="New Invoice"
              title="New Invoice (Ctrl+I)"
              className="px-2.5 h-9 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-500 text-white shadow-sm flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
              <span>Invoice</span>
            </a>
            <HeaderUndoButton compact />
            <MobileSeasonButton />
            <MobileGlobalSearchButton />
            <button
              type="button"
              onClick={() => setCalcOpen((prev) => !prev)}
              aria-label="Calculator (Alt+C)"
              title="Calculator (Alt+C)"
              className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 text-emerald-50 flex items-center justify-center cursor-pointer transition-colors"
            >
              <Calculator className="w-4 h-4" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label="Sign out"
              className="w-9 h-9 rounded-lg bg-white/10 hover:bg-red-600 text-emerald-100 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <LogOut className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>
        </header>

        {/* Desktop Global Topbar */}
        <header className="hidden md:block sticky top-0 z-20 no-print bg-[#eff5ec]/90 dark:bg-[#09110d]/85 backdrop-blur-md border-b border-emerald-950/8 dark:border-emerald-900/40">
          <div className="w-full max-w-[1360px] mx-auto px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
            <div className="flex-1 min-w-0 max-w-md">
              <GlobalSearchBar />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <HeaderSeasonSwitcher />
              <HeaderUndoButton />
              <button
                type="button"
                onClick={() => setCalcOpen((prev) => !prev)}
                title="Calculator (Alt+C)"
                aria-label="Calculator (Alt+C)"
                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer shrink-0 ${
                  calcOpen
                    ? 'bg-emerald-700 border-emerald-700 text-white dark:bg-emerald-600 dark:border-emerald-600'
                    : 'bg-white hover:bg-slate-50 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-600'
                }`}
              >
                <img
                  src="./assets/aistudio/calculator_84dc6266.png"
                  alt=""
                  draggable={false}
                  className="w-4 h-4 object-contain shrink-0"
                />
              </button>
              {!isNewInvoicePage && (
                <a
                  href="#/invoice/new"
                  title="New Invoice (Ctrl+I)"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 dark:bg-orange-500 dark:hover:bg-orange-400 text-white shadow-sm transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
                  <span>New Invoice</span>
                  <span className="hidden xl:inline text-[10px] font-normal opacity-85 ml-0.5">
                    Ctrl+I
                  </span>
                </a>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-20 md:pb-8">
          <div key={routeKey} className="kb-page-enter">
            {children}
          </div>
        </main>

        {/* Mobile Scrollable Bottom Nav */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white dark:bg-[#0f1813] border-t border-emerald-900/10 dark:border-emerald-900/45 flex items-center overflow-x-auto px-1"
        >
          {NAV_ITEMS.map(({ href, key, icon: Icon }) => {
            const active = isRouteActive(currentHash, href);
            return (
              <a
                key={href}
                href={href}
                className={`flex-[0_0_68px] h-full flex flex-col items-center justify-center gap-0.5 text-[10px] whitespace-nowrap px-1 ${
                  active
                    ? 'text-emerald-800 dark:text-emerald-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`w-7 h-6 rounded-md flex items-center justify-center ${
                    active ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300' : ''
                  }`}
                >
                  <Icon className="w-4 h-4" strokeWidth={active ? 2.3 : 1.9} />
                </span>
                <span className="truncate max-w-[62px]">{translate(lang, key)}</span>
              </a>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
