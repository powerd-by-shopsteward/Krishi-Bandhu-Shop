import { useEffect, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext.tsx';
import { SeasonProvider, useSeason } from './context/SeasonContext.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { CalculatorWidget } from './components/ui/CalculatorWidget.tsx';
import { ConfirmDialog, LoadingState, ToastContainer } from './components/ui/Primitives.tsx';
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

  useEffect(() => {
    const onHash = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyC' || e.key.toLowerCase() === 'c')) {
        e.preventDefault();
        setCalcOpen((prev) => !prev);
        return;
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
  else if (path.startsWith('/supplier/')) page = <SupplierProfilePage supplierId={path.slice(10)} />;
  else if (path === '/purchases') page = <PurchasesPage />;
  else if (path === '/returns') page = <ReturnsPage />;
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
