import React, { useEffect, useState } from 'react';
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
import { MobileGlobalSearchButton } from '../ui/GlobalSearch.tsx';
import { HeaderUndoButton, MobileSeasonButton } from '../ui/SeasonControls.tsx';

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

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#eff5ec] dark:bg-[#0a0a0a] text-slate-900 dark:text-neutral-100">
      {/* Desktop Deep-Green Collapsible Sidebar */}
      <aside
        className={`hidden md:flex md:flex-col md:shrink-0 md:sticky md:top-0 md:h-screen sidebar-scroll bg-emerald-900 dark:bg-[#111512] text-emerald-50 border-r border-emerald-800/80 dark:border-neutral-800/90 transition-[width] duration-200 ease-out overflow-y-auto overflow-x-hidden ${
          collapsed ? 'md:w-[74px] px-2' : 'md:w-60 px-3'
        } py-4`}
      >
        {/* Brand + Collapse Toggle */}
        <div
          className={`flex items-center mb-5 ${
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
              <span className="font-display text-sm font-bold text-white tracking-tight truncate group-hover:text-emerald-200 transition-colors">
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

        {/* Navigation Links (grouped for clarity) */}
        <nav className="flex-1 flex flex-col gap-3.5" aria-label="Main navigation">
          {NAV_SECTIONS.map((section, sectionIdx) => (
            <div key={section.title} className="flex flex-col gap-0.5">
              {!collapsed ? (
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-emerald-200/55 dark:text-neutral-500 select-none">
                  {section.title}
                </div>
              ) : (
                sectionIdx > 0 && (
                  <div
                    aria-hidden="true"
                    className="h-px bg-white/10 dark:bg-neutral-800 mx-2.5 mb-1.5 -mt-1.5"
                  />
                )
              )}
              {section.items.map(({ href, key, icon: Icon }) => {
                const active = isRouteActive(currentHash, href);
                const label = translate(lang, key);
                return (
                  <a
                    key={href}
                    href={href}
                    title={collapsed ? label : undefined}
                    aria-label={label}
                    className={`group relative flex items-center rounded-xl transition-all duration-150 ease-out whitespace-nowrap ${
                      collapsed ? 'justify-center h-9 w-full' : 'gap-2.5 px-2.5 h-9'
                    } ${
                      active
                        ? 'bg-white text-emerald-950 font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.16)] dark:bg-emerald-500/15 dark:text-emerald-300 dark:shadow-none dark:ring-1 dark:ring-emerald-500/30'
                        : 'text-emerald-50/85 dark:text-neutral-300 hover:bg-white/10 dark:hover:bg-neutral-800/80 hover:text-white dark:hover:text-neutral-100'
                    }`}
                  >
                    <Icon
                      className={`w-[17px] h-[17px] shrink-0 transition-colors duration-150 ${
                        active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-emerald-200/80 dark:text-neutral-400 group-hover:text-white dark:group-hover:text-emerald-300'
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

        {/* Bottom Sign Out */}
        <div className="pt-3 mt-3 border-t border-white/15 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => void handleLogout()}
            title={collapsed ? translate(lang, 'logout') : undefined}
            aria-label={translate(lang, 'logout')}
            className={`w-full flex items-center justify-center gap-2 rounded-xl text-xs font-medium text-emerald-100 dark:text-neutral-300 bg-white/10 dark:bg-neutral-900 hover:bg-red-600 hover:text-white dark:hover:bg-red-600/90 cursor-pointer transition-all duration-150 ${
              collapsed ? 'p-2' : 'px-3 py-2.5'
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" strokeWidth={2} />
            {!collapsed && <span>{translate(lang, 'logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Header (compact: 52px tall, deep emerald theme) */}
        <header className="md:hidden sticky top-0 z-30 h-13 px-3 bg-emerald-900 dark:bg-[#111512] text-white border-b border-emerald-800 dark:border-neutral-800 flex items-center justify-between gap-2">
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

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-20 md:pb-8">
          {children}
        </main>

        {/* Mobile Scrollable Bottom Nav */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white dark:bg-[#141414] border-t border-emerald-900/10 dark:border-neutral-800 flex items-center overflow-x-auto px-1"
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
