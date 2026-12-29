import { useEffect, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext.tsx';
import { SeasonProvider, useSeason } from './context/SeasonContext.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { CalculatorWidget } from './components/ui/CalculatorWidget.tsx';
import { ConfirmDialog, LoadingState, ToastContainer } from './components/ui/Primitives.tsx';
import { KeyboardShortcutsModal } from './components/ui/KeyboardShortcutsModal.tsx';
import { QuickCreateModal } from './components/ui/QuickCreateModal.tsx';
import { NoActiveSeasonModal, SeasonManagerModal } from './components/ui/SeasonControls.tsx';
import { ThemeTransitionOverlay } from './components/ui/ThemeTransitionOverlay.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { PortalPage } from './pages/PortalPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { CustomersPage } from './pages/CustomersPage.tsx';
import { CustomerProfilePage } from './pages/CustomerProfilePage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { SeedsPage } from './pages/SeedsPage.tsx';
import { InvoicesPage } from './pages/InvoicesPage.tsx';
import { NewInvoicePage } from './pages/NewInvoicePage.tsx';
import { InvoiceViewPage } from './pages/InvoiceViewPage.tsx';
import { SuppliersPage } from './pages/SuppliersPage.tsx';
import { SupplierProfilePage } from './pages/SupplierProfilePage.tsx';
import { PurchasesPage } from './pages/PurchasesPage.tsx';
import { ReturnsPage } from './pages/ReturnsPage.tsx';
import { ExpensesPage } from './pages/ExpensesPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { PnLPage } from './pages/PnLPage.tsx';
import { MarginPage } from './pages/MarginPage.tsx';
import { ShopHealthPage } from './pages/ShopHealthPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { MyShopPage } from './pages/MyShopPage.tsx';

function parseHash(rawHash: string): { path: string; params: URLSearchParams } {
  const cleaned = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const [pathPart, queryPart] = (cleaned || '/').split('?');
  return {
    path: pathPart.startsWith('/') ? pathPart : `/${pathPart}`,
    params: new URLSearchParams(queryPart || ''),
  };
}

function AppRouter() {
  const { authLoading, authenticated, setCalcOpen } = useApp();
  const { performUndo } = useSeason();
  const [hash, setHash] = useState(() => window.location.hash || '#/');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);

  useEffect(() => {
    const onHash = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onOpenShortcuts = () => setShortcutsOpen(true);
    window.addEventListener('kb:open-shortcuts', onOpenShortcuts);
    return () => window.removeEventListener('kb:open-shortcuts', onOpenShortcuts);
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const ALT_NAV_ROUTES: Record<string, string> = {
      '1': '#/',
      '2': '#/customers',
      '3': '#/products',
      '4': '#/invoices',
      '5': '#/suppliers',
      '6': '#/purchases',
      '7': '#/returns',
      '8': '#/expenses',
      '9': '#/analytics',
      '0': '#/myshop',
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const lower = e.key.toLowerCase();
        if (e.code === 'Equal' || e.key === '=') {
          e.preventDefault();
          setCalcOpen((prev) => !prev);
          return;
        }
        if (e.code === 'KeyC' || lower === 'c') {
          if (document.querySelector('[role="dialog"]')) return;
          e.preventDefault();
          const ev = new CustomEvent('kb:quick-create', { cancelable: true });
          const notHandled = window.dispatchEvent(ev);
          if (notHandled) {
            setQuickCreateOpen(true);
          }
          return;
        }
        if (e.code === 'KeyS' || lower === 's') {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('kb:toggle-season'));
          return;
        }
        const digitMatch = /^Digit([0-9])$/.exec(e.code);
        const navKey = digitMatch ? digitMatch[1] : ALT_NAV_ROUTES[e.key] ? e.key : '';
        if (navKey && ALT_NAV_ROUTES[navKey]) {
          e.preventDefault();
          window.location.hash = ALT_NAV_ROUTES[navKey];
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditingText =
        tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (isEditingText) return;
        e.preventDefault();
        void performUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'i') {
        if (isEditingText) return;
        e.preventDefault();
        window.location.hash = '#/invoice/new';
        return;
      }

      if (isEditingText) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (e.key === '/' && !e.shiftKey && !document.querySelector('[role="dialog"]')) {
        const listSearch = document.querySelector<HTMLInputElement>('main input[data-kb-list-search="true"]');
        if (listSearch) {
          e.preventDefault();
          listSearch.focus();
          listSearch.select();
        } else {
          // Fallback: focus the header global search bar
          const globalSearch = document.querySelector<HTMLInputElement>('header input[type="text"], header input[type="search"]');
          if (globalSearch) {
            e.preventDefault();
            globalSearch.focus();
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authenticated, setCalcOpen, performUndo]);

  const { path, params } = parseHash(hash);

  // Public customer portal route bypasses owner login
  if (path.startsWith('/c/')) {
    const token = path.slice(3).trim();
    return <PortalPage token={token} />;
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <LoadingState label="Starting Krishi Bandhu..." />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <>
        <LoginPage />
        <ToastContainer />
      </>
    );
  }

  let page = <DashboardPage />;
  if (path === '/customers') page = <CustomersPage />;
  else if (path.startsWith('/customer/')) page = <CustomerProfilePage id={path.slice(10)} />;
  else if (path === '/products') page = <ProductsPage initialSearch={params.get('search') || ''} />;
  else if (path === '/seeds') page = <SeedsPage />;
  else if (path === '/invoices') page = <InvoicesPage />;
  else if (path === '/invoice/new') page = <NewInvoicePage />;
  else if (path.startsWith('/invoice/')) {
    page = <InvoiceViewPage invoiceId={path.slice(9)} autoPrint={params.get('print') === '1'} />;
  } else if (path === '/suppliers') page = <SuppliersPage />;
  else if (path.startsWith('/supplier/')) {
    page = <SupplierProfilePage supplierId={path.slice(10)} autoNewBill={params.get('newBill') === '1'} />;
  } else if (path === '/purchases') page = <PurchasesPage />;
  else if (path === '/returns') page = <ReturnsPage autoNewReturn={params.get('newReturn') === '1'} />;
  else if (path === '/expenses') page = <ExpensesPage />;
  else if (path === '/analytics') page = <AnalyticsPage />;
  else if (path === '/pnl') page = <PnLPage />;
  else if (path === '/margin') page = <MarginPage />;
  else if (path === '/shop-health') page = <ShopHealthPage />;
  else if (path === '/reports') page = <ReportsPage />;
  else if (path === '/myshop') page = <MyShopPage />;

  return (
    <AppShell currentHash={hash}>
      {page}
      <CalculatorWidget />
      <SeasonManagerModal />
      <NoActiveSeasonModal />
      <ToastContainer />
      <ConfirmDialog />
      <QuickCreateModal open={quickCreateOpen} onClose={() => setQuickCreateOpen(false)} />
      <KeyboardShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </AppShell>
  );
}

export default function App() {
  return (
    <AppProvider>
      <SeasonProvider>
        <AppRouter />
      </SeasonProvider>
      <ThemeTransitionOverlay />
    </AppProvider>
  );
}
