export type LangCode = 'en' | 'bn';
export type ThemeMode = 'light' | 'dark';
export type PaymentMode = 'cash' | 'upi' | 'bank' | 'cheque';
export type StockStatus = 'OK' | 'LOW' | 'OUT';
export type DateRangePreset = 'all' | 'today' | 'week' | 'month' | 'year' | 'custom';

export interface ShopSettings {
  id?: number;
  shop_name: string;
  owner_name: string;
  address: string;
  license: string;
  upi: string;
  phone: string;
  email: string;
  logo: string;
  updated_at?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  farmer_id?: string;
  joined_date: string;
  tx_time: string;
  share_token: string;
  total_bought: number;
  total_paid: number;
  due: number;
  rating: number;
  created_at?: string;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  dual: boolean;
  unit: string | null;
  price: number | null;
  base_unit: string | null;
  pack_unit: string | null;
  pack_size: number | null;
  price_base: number;
  price_pack: number;
  cost: number;
  stock: number;
  low_stock_alert: number;
  primary_unit: 'base_unit' | 'pack_unit';
  created_at?: string;
}

export interface ProductWithComputed extends Product {
  display: {
    primary: string;
    secondary: string;
    stockLabel: string;
    packStr: string;
    baseStr: string;
    fullText: string;
    subline: string;
    priceText: string;
  };
  status: StockStatus;
  costValue: number;
  retailValue: number;
}

export interface Season {
  id: string;
  name: string;
  status: 'active' | 'ended';
  started_at: string;
  ended_at: string | null;
  notes: string;
  created_at?: string;
}

export interface SeasonSalesBreakdownRow {
  seasonId: string;
  name: string;
  status: 'active' | 'ended' | 'untagged';
  started_at?: string;
  ended_at?: string | null;
  invoiceCount: number;
  totalSales: number;
  totalPaid: number;
  totalDue: number;
}

export interface Invoice {
  id: string;
  invoice_no: string;
  customer_id: string | null;
  season_id?: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  due: number;
  notes: string;
  invoice_date: string;
  tx_time: string;
  created_at?: string;
}

export interface InvoiceItem {
  id?: string;
  invoice_id?: string;
  product_id: string | null;
  product_name: string;
  dual: boolean;
  base_unit: string | null;
  pack_unit: string | null;
  pack_size: number | null;
  price_base: number;
  price_pack: number;
  unit: string | null;
  qty: number;
  price: number;
  total: number;
  cost_basis?: number | null;
  cogs_total?: number | null;
  batch_allocations?: BatchAllocation[];
  created_at?: string;
}

export interface BatchAllocation {
  batch_id: string | null;
  qty: number;
  unit_cost: number;
  source?: string;
}

export interface ProductBatch {
  id: string;
  product_id: string;
  supplier_invoice_id: string | null;
  supplier_invoice_item_id: string | null;
  source: 'opening' | 'purchase' | 'restock' | 'return' | 'manual';
  received_date: string;
  unit_cost: number;
  qty_received: number;
  qty_remaining: number;
  notes: string;
  created_at?: string;
}

export interface Payment {
  id: string;
  customer_id: string;
  season_id?: string | null;
  amount: number;
  mode: PaymentMode;
  notes: string;
  payment_date: string;
  tx_time: string;
  created_at?: string;
}

export interface Supplier {
  id: string;
  name: string;
  shop_name: string;
  phone: string;
  email: string;
  address: string;
  gst: string;
  category: string;
  notes: string;
  opening_balance: number;
  joined_date: string;
  tx_time: string;
  created_at?: string;
}

export interface SupplierTotals {
  total_purchase: number;
  total_paid: number;
  total_due: number;
  bill_paid: number;
  extra_paid: number;
  opening: number;
}

export interface SupplierWithTotals extends Supplier {
  totals: SupplierTotals;
}

export type SupplierBillMode = 'amount' | 'itemized';

export interface SupplierInvoiceItem {
  id?: string;
  supplier_invoice_id?: string;
  product_id: string | null;
  product_name: string;
  dual: boolean;
  unit: string;
  base_unit: string | null;
  pack_unit: string | null;
  pack_size: number | null;
  qty: number;
  base_qty: number;
  rate: number;
  cost_per_base: number;
  total: number;
  update_product_cost: boolean;
  created_at?: string;
}

export interface SupplierInvoice {
  id: string;
  supplier_id: string;
  season_id?: string | null;
  bill_no: string;
  bill_date: string;
  tx_time: string;
  bill_mode?: SupplierBillMode;
  item_count?: number;
  items?: SupplierInvoiceItem[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  balance?: number;
  notes: string;
  created_at?: string;
}

export interface SupplierPayment {
  id: string;
  supplier_id: string;
  season_id?: string | null;
  amount: number;
  mode: PaymentMode;
  notes: string;
  payment_date: string;
  tx_time: string;
  created_at?: string;
}

export interface ReturnRecord {
  id: string;
  invoice_id: string | null;
  customer_id: string | null;
  season_id?: string | null;
  product_id: string | null;
  product_name: string;
  unit: string;
  qty: number;
  base_qty: number;
  amount: number;
  reason: string;
  return_date: string;
  tx_time: string;
  created_at?: string;
}

export interface Expense {
  id: string;
  season_id?: string | null;
  category: string;
  amount: number;
  notes: string;
  expense_date: string;
  tx_time: string;
  created_at?: string;
}

export interface OverdueInvoice extends Invoice {
  ageDays: number;
  customerName: string;
  customerPhone: string;
}

export type SalesTrendRange = '8w' | '12m' | '3y' | 'yearly';
export type SeasonTrendRange = 'days' | 'weeks';

export interface SalesTrendPoint {
  key: string;
  label: string;
  subLabel: string;
  value: number;
  count: number;
}

export interface SalesTrendSeries {
  range: SalesTrendRange | SeasonTrendRange;
  subtitle: string;
  avgLabel: string;
  labels: string[];
  values: number[];
  counts: number[];
  total: number;
  average: number;
  peakLabel: string;
  peakValue: number;
  points: SalesTrendPoint[];
}

export interface SeasonSalesTrends {
  seasonId: string;
  seasonName: string;
  status: 'active' | 'ended';
  startDate: string;
  endDate: string;
  dayCount: number;
  defaultView: SeasonTrendRange;
  days: SalesTrendSeries;
  weeks: SalesTrendSeries;
}

export interface DashboardSummary {
  totalSales: number;
  invoiceCount: number;
  todaySales: number;
  customerDue: number;
  customersWithDue: number;
  overdueTotal: number;
  overdueList: OverdueInvoice[];
  supplierDue: number;
  suppliersWithDue: number;
  supplierCount: number;
  customerCount: number;
  productCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  lowStockProducts: ProductWithComputed[];
  monthlyLabels: string[];
  monthlyValues: number[];
  trends: Record<SalesTrendRange, SalesTrendSeries>;
  seasonTrends?: SeasonSalesTrends | null;
  todayInvoices: Invoice[];
  customersDueList: Customer[];
  suppliersDueList: SupplierWithTotals[];
}

export interface StatementEntry {
  date: string;
  type: 'Invoice' | 'Payment';
  ref: string;
  debit: number;
  credit: number;
  balance: number;
  id: string;
}

export interface PnLRow {
  key: string;
  name: string;
  qty: number;
  unit: string;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
}

export interface PnLSummary {
  from: string;
  to: string;
  totalRevenue: number;
  totalCost: number;
  profit: number;
  margin: number;
  invoiceCount: number;
  rows: PnLRow[];
}

export interface MarginItemDetail {
  item: InvoiceItem;
  productExists: boolean;
  costPerBase: number;
  baseQty: number;
  revenue: number;
  netRevenue: number;
  cost: number;
  profit: number;
  margin: number;
  unit: string;
}

export interface InvoiceMarginRow {
  invoice: Invoice;
  customerName: string;
  revenue: number;
  subtotal: number;
  totalCost: number;
  profit: number;
  margin: number;
  itemCount: number;
  items: MarginItemDetail[];
}

export interface MarginSummary {
  from: string;
  to: string;
  totalRevenue: number;
  totalCost: number;
  totalProfit: number;
  avgMargin: number;
  invoiceCount: number;
  rows: InvoiceMarginRow[];
}

export interface ShopHealthMetrics {
  grossSales: number;
  totalReturns: number;
  netSales: number;
  totalPurchases: number;
  customerDue: number;
  supplierDue: number;
  stockValue: number;
  totalExpenses: number;
  profit: number;
  margin: number;
  invoiceCount: number;
}

export interface ShopHealthTrendPoint {
  month: string;
  sales: number;
  purchases: number;
  expenses: number;
  profit: number;
}

export interface ShopHealthResponse {
  from: string;
  to: string;
  preset: DateRangePreset;
  includeSupplierDue: boolean;
  current: ShopHealthMetrics;
  previous: ShopHealthMetrics | null;
  trend: ShopHealthTrendPoint[];
}

export interface SeedsProductRow {
  product: ProductWithComputed;
  soldQty: number;
  unit: string;
  revenue: number;
  cost: number;
  profit: number;
}

export interface SeedsDashboardResponse {
  totalStockCost: number;
  totalStockRetail: number;
  totalStockQty: number;
  totalRevenue: number;
  totalCost: number;
  totalProfit: number;
  soldItemsCount: number;
  rows: SeedsProductRow[];
}

export interface AnalyticsResponse {
  daily: { date: string; sales: number; purchase: number }[];
  monthly: { month: string; sales: number; purchase: number }[];
  paidTotal: number;
  dueTotal: number;
  totalSales: number;
  totalPurchase: number;
  invoiceCount?: number;
  purchaseCount?: number;
  collectionRate?: number;
  avgInvoiceValue?: number;
  netCashflow?: number;
  dailyWindow?: { date: string; label: string; sales: number; purchase: number }[];
  monthly12?: { month: string; label: string; sales: number; purchase: number }[];
  bestDay?: { date: string; label: string; sales: number } | null;
  bestMonth?: { month: string; label: string; sales: number } | null;
}

export interface RangeReportResponse {
  from: string;
  to: string;
  totalSales: number;
  totalPaid: number;
  totalDue: number;
  totalPurchases: number;
  paymentsOnlyTotal: number;
  invoices: (Invoice & { customerName: string })[];
  payments: (Payment & { customerName: string })[];
  purchases: (SupplierInvoice & { supplierName: string; balance: number })[];
}

export interface AuthStatusResponse {
  configured: boolean;
  authenticated: boolean;
  user: { id: string; email: string } | null;
  loginAt?: number | null;
  expiresAt?: number | null;
  message?: string;
}

export interface FullBackupPayload {
  version: number;
  exported_at: string;
  settings: ShopSettings;
  seasons?: Season[];
  customers: Customer[];
  products: Product[];
  invoices: Invoice[];
  invoice_items: InvoiceItem[];
  payments: Payment[];
  suppliers: Supplier[];
  supplier_invoices: SupplierInvoice[];
  supplier_payments: SupplierPayment[];
  returns: ReturnRecord[];
  expenses: Expense[];
}

export interface PortalData {
  customer: Customer;
  invoices: Invoice[];
  payments: Payment[];
  settings: Partial<ShopSettings>;
}
