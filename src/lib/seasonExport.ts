import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  Customer,
  Expense,
  FullBackupPayload,
  Invoice,
  InvoiceItem,
  Payment,
  Product,
  ReturnRecord,
  Season,
  ShopSettings,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
} from '../shared/types.ts';
import { fmtDate, formatInrNumber, formatInvoiceQty, todayStr } from '../shared/formatters.ts';
import { computeCustomerSeasonTotals, computeSupplierSeasonTotals } from '../shared/seasons.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function rs(value: number | string | null | undefined): string {
  return `Rs.${formatInrNumber(value)}`;
}

function safeFileSlug(name: string): string {
  const cleaned = String(name || 'season')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'season';
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  return (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? fallback;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revocation slightly so consecutive browser downloads both finish cleanly
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export interface SeasonBackupJson extends FullBackupPayload {
  export_scope: 'season';
  season_scope: {
    id: string;
    name: string;
    status: Season['status'];
    started_at: string;
    ended_at: string | null;
    notes: string;
  };
}

export interface CustomerSeasonReportRow {
  customer: Customer;
  invoiceCount: number;
  paymentCount: number;
  seasonBought: number;
  seasonPaid: number;
  seasonDue: number;
  overallDue: number;
}

export interface SupplierSeasonReportRow {
  supplier: Supplier;
  billCount: number;
  paymentCount: number;
  seasonPurchased: number;
  seasonPaid: number;
  seasonDue: number;
  overallDue: number;
}

export interface SeasonReportData {
  season: Season;
  settings: ShopSettings;
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  payments: Payment[];
  supplierInvoices: SupplierInvoice[];
  supplierPayments: SupplierPayment[];
  returns: ReturnRecord[];
  expenses: Expense[];
  customersById: Map<string, Customer>;
  suppliersById: Map<string, Supplier>;
  summary: {
    totalSales: number;
    invoicePaid: number;
    extraCustomerPaid: number;
    totalCollected: number;
    seasonSalesDue: number;
    totalPurchases: number;
    billPaid: number;
    extraSupplierPaid: number;
    totalSupplierPaid: number;
    seasonPurchaseDue: number;
    totalReturns: number;
    totalExpenses: number;
    netCashflow: number;
    overallCustomerDueTotal: number;
    overallSupplierDueTotal: number;
  };
  customerRows: CustomerSeasonReportRow[];
  otherCustomersWithDue: { customer: Customer; overallDue: number }[];
  supplierRows: SupplierSeasonReportRow[];
  otherSuppliersWithDue: { supplier: Supplier; overallDue: number }[];
}

/** Builds a strictly season-scoped v3-compatible backup JSON payload. */
export function buildSeasonBackupJson(backup: FullBackupPayload, season: Season): SeasonBackupJson {
  const sid = season.id;

  const invoices = (backup.invoices || []).filter((i) => i.season_id === sid);
  const invoiceIds = new Set(invoices.map((i) => i.id));
  const invoice_items = (backup.invoice_items || []).filter(
    (it) => it.invoice_id && invoiceIds.has(it.invoice_id)
  );
  const payments = (backup.payments || []).filter((p) => p.season_id === sid);
  const supplier_invoices = (backup.supplier_invoices || []).filter((b) => b.season_id === sid);
  const supplier_payments = (backup.supplier_payments || []).filter((p) => p.season_id === sid);
  const returns = (backup.returns || []).filter((r) => r.season_id === sid);
  const expenses = (backup.expenses || []).filter((e) => e.season_id === sid);

  const referencedCustomerIds = new Set<string>();
  for (const inv of invoices) if (inv.customer_id) referencedCustomerIds.add(inv.customer_id);
  for (const pay of payments) if (pay.customer_id) referencedCustomerIds.add(pay.customer_id);
  for (const ret of returns) if (ret.customer_id) referencedCustomerIds.add(ret.customer_id);

  const referencedSupplierIds = new Set<string>();
  for (const bill of supplier_invoices) if (bill.supplier_id) referencedSupplierIds.add(bill.supplier_id);
  for (const sp of supplier_payments) if (sp.supplier_id) referencedSupplierIds.add(sp.supplier_id);

  const referencedProductIds = new Set<string>();
  for (const it of invoice_items) if (it.product_id) referencedProductIds.add(it.product_id);
  for (const ret of returns) if (ret.product_id) referencedProductIds.add(ret.product_id);

  const customers: Customer[] = (backup.customers || []).filter((c) => referencedCustomerIds.has(c.id));
  const suppliers: Supplier[] = (backup.suppliers || []).filter((s) => referencedSupplierIds.has(s.id));
  const products: Product[] = (backup.products || []).filter((p) => referencedProductIds.has(p.id));

  return {
    version: 3,
    exported_at: new Date().toISOString(),
    export_scope: 'season',
    season_scope: {
      id: season.id,
      name: season.name,
      status: season.status,
      started_at: season.started_at,
      ended_at: season.ended_at ?? null,
      notes: season.notes || '',
    },
    settings: backup.settings,
    seasons: [season],
    customers,
    products,
    invoices,
    invoice_items,
    payments,
    suppliers,
    supplier_invoices,
    supplier_payments,
    returns,
    expenses,
  };
}

function computeSupplierOverallDue(
  supplier: Supplier,
  allBills: SupplierInvoice[],
  allPayments: SupplierPayment[]
): number {
  const sBills = allBills.filter((b) => b.supplier_id === supplier.id);
  const sPays = allPayments.filter((p) => p.supplier_id === supplier.id);
  const opening = round2(Number(supplier.opening_balance || 0));
  const purchased = round2(sBills.reduce((sum, b) => sum + Number(b.total || 0), 0));
  const billPaid = round2(sBills.reduce((sum, b) => sum + Number(b.paid || 0), 0));
  const extraPaid = round2(sPays.reduce((sum, p) => sum + Number(p.amount || 0), 0));
  return Math.max(0, round2(opening + purchased - (billPaid + extraPaid)));
}

/** Computes all metrics, customer/supplier dues (Season + Overall Real), and ledger lists for a season PDF. */
export function computeSeasonReportData(backup: FullBackupPayload, season: Season): SeasonReportData {
  const sid = season.id;
  const allCustomers = backup.customers || [];
  const allSuppliers = backup.suppliers || [];
  const allInvoices = backup.invoices || [];
  const allPayments = backup.payments || [];
  const allSupplierInvoices = backup.supplier_invoices || [];
  const allSupplierPayments = backup.supplier_payments || [];
  const allReturns = backup.returns || [];
  const allExpenses = backup.expenses || [];
  const allInvoiceItems = backup.invoice_items || [];

  const customersById = new Map<string, Customer>();
  for (const c of allCustomers) customersById.set(c.id, c);

  const suppliersById = new Map<string, Supplier>();
  for (const s of allSuppliers) suppliersById.set(s.id, s);

  const invoices = allInvoices
    .filter((i) => i.season_id === sid)
    .sort((a, b) => (a.invoice_date || '').localeCompare(b.invoice_date || '') || (a.invoice_no || '').localeCompare(b.invoice_no || ''));
  const invoiceIds = new Set(invoices.map((i) => i.id));
  const invoiceItems = allInvoiceItems.filter((it) => it.invoice_id && invoiceIds.has(it.invoice_id));

  const payments = allPayments
    .filter((p) => p.season_id === sid)
    .sort((a, b) => (a.payment_date || '').localeCompare(b.payment_date || ''));

  const supplierInvoices = allSupplierInvoices
    .filter((b) => b.season_id === sid)
    .sort((a, b) => (a.bill_date || '').localeCompare(b.bill_date || '') || (a.bill_no || '').localeCompare(b.bill_no || ''));

  const supplierPayments = allSupplierPayments
    .filter((p) => p.season_id === sid)
    .sort((a, b) => (a.payment_date || '').localeCompare(b.payment_date || ''));

  const returns = allReturns
    .filter((r) => r.season_id === sid)
    .sort((a, b) => (a.return_date || '').localeCompare(b.return_date || ''));

  const expenses = allExpenses
    .filter((e) => e.season_id === sid)
    .sort((a, b) => (a.expense_date || '').localeCompare(b.expense_date || ''));

  // Summary metrics
  const totalSales = round2(invoices.reduce((s, i) => s + Number(i.total || 0), 0));
  const invoicePaid = round2(invoices.reduce((s, i) => s + Number(i.paid || 0), 0));
  const extraCustomerPaid = round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const totalCollected = round2(invoicePaid + extraCustomerPaid);
  const seasonSalesDue = Math.max(0, round2(totalSales - totalCollected));

  const totalPurchases = round2(supplierInvoices.reduce((s, b) => s + Number(b.total || 0), 0));
  const billPaid = round2(supplierInvoices.reduce((s, b) => s + Number(b.paid || 0), 0));
  const extraSupplierPaid = round2(supplierPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const totalSupplierPaid = round2(billPaid + extraSupplierPaid);
  const seasonPurchaseDue = Math.max(0, round2(totalPurchases - totalSupplierPaid));

  const totalReturns = round2(returns.reduce((s, r) => s + Number(r.amount || 0), 0));
  const totalExpenses = round2(expenses.reduce((s, e) => s + Number(e.amount || 0), 0));
  const netCashflow = round2(totalCollected - totalSupplierPaid - totalExpenses);

  // Customers active in this season
  const activeCustomerIds = new Set<string>();
  for (const inv of invoices) if (inv.customer_id) activeCustomerIds.add(inv.customer_id);
  for (const pay of payments) if (pay.customer_id) activeCustomerIds.add(pay.customer_id);
  for (const ret of returns) if (ret.customer_id) activeCustomerIds.add(ret.customer_id);

  const customerRows: CustomerSeasonReportRow[] = [];
  const otherCustomersWithDue: { customer: Customer; overallDue: number }[] = [];

  for (const c of allCustomers) {
    const overallDue = Math.max(0, round2(Number(c.due || 0)));
    if (activeCustomerIds.has(c.id)) {
      const cInv = invoices.filter((i) => i.customer_id === c.id);
      const cPay = payments.filter((p) => p.customer_id === c.id);
      const totals = computeCustomerSeasonTotals(cInv, cPay, sid);
      customerRows.push({
        customer: c,
        invoiceCount: totals.invoiceCount,
        paymentCount: totals.paymentCount,
        seasonBought: totals.bought,
        seasonPaid: totals.paid,
        seasonDue: totals.due,
        overallDue,
      });
    } else if (overallDue > 0) {
      otherCustomersWithDue.push({ customer: c, overallDue });
    }
  }

  customerRows.sort(
    (a, b) =>
      b.seasonDue - a.seasonDue ||
      b.overallDue - a.overallDue ||
      b.seasonBought - a.seasonBought ||
      a.customer.name.localeCompare(b.customer.name)
  );
  otherCustomersWithDue.sort((a, b) => b.overallDue - a.overallDue || a.customer.name.localeCompare(b.customer.name));

  // Suppliers active in this season
  const activeSupplierIds = new Set<string>();
  for (const bill of supplierInvoices) if (bill.supplier_id) activeSupplierIds.add(bill.supplier_id);
  for (const sp of supplierPayments) if (sp.supplier_id) activeSupplierIds.add(sp.supplier_id);

  const supplierRows: SupplierSeasonReportRow[] = [];
  const otherSuppliersWithDue: { supplier: Supplier; overallDue: number }[] = [];

  for (const sup of allSuppliers) {
    const overallDue = computeSupplierOverallDue(sup, allSupplierInvoices, allSupplierPayments);
    if (activeSupplierIds.has(sup.id)) {
      const sBills = supplierInvoices.filter((b) => b.supplier_id === sup.id);
      const sPays = supplierPayments.filter((p) => p.supplier_id === sup.id);
      const totals = computeSupplierSeasonTotals(sBills, sPays, sid);
      supplierRows.push({
        supplier: sup,
        billCount: totals.billCount,
        paymentCount: sPays.length,
        seasonPurchased: totals.purchased,
        seasonPaid: totals.paid,
        seasonDue: totals.due,
        overallDue,
      });
    } else if (overallDue > 0) {
      otherSuppliersWithDue.push({ supplier: sup, overallDue });
    }
  }

  supplierRows.sort(
    (a, b) =>
      b.seasonDue - a.seasonDue ||
      b.overallDue - a.overallDue ||
      b.seasonPurchased - a.seasonPurchased ||
      a.supplier.name.localeCompare(b.supplier.name)
  );
  otherSuppliersWithDue.sort((a, b) => b.overallDue - a.overallDue || a.supplier.name.localeCompare(b.supplier.name));

  const overallCustomerDueTotal = round2(allCustomers.reduce((s, c) => s + Math.max(0, Number(c.due || 0)), 0));
  const overallSupplierDueTotal = round2(
    allSuppliers.reduce((s, sup) => s + computeSupplierOverallDue(sup, allSupplierInvoices, allSupplierPayments), 0)
  );

  return {
    season,
    settings: backup.settings,
    invoices,
    invoiceItems,
    payments,
    supplierInvoices,
    supplierPayments,
    returns,
    expenses,
    customersById,
    suppliersById,
    summary: {
      totalSales,
      invoicePaid,
      extraCustomerPaid,
      totalCollected,
      seasonSalesDue,
      totalPurchases,
      billPaid,
      extraSupplierPaid,
      totalSupplierPaid,
      seasonPurchaseDue,
      totalReturns,
      totalExpenses,
      netCashflow,
      overallCustomerDueTotal,
      overallSupplierDueTotal,
    },
    customerRows,
    otherCustomersWithDue,
    supplierRows,
    otherSuppliersWithDue,
  };
}

function drawSectionHeading(doc: jsPDF, title: string, y: number, subtitle?: string): number {
  if (y > 258) {
    doc.addPage();
    y = 18;
  }
  doc.setFillColor(236, 253, 245);
  doc.rect(14, y - 4.5, 182, subtitle ? 11 : 7.5, 'F');
  doc.setDrawColor(21, 128, 61);
  doc.setLineWidth(0.8);
  doc.line(14, y - 4.5, 14, y + (subtitle ? 6.5 : 3));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(6, 78, 59);
  doc.text(title, 18, y + 0.5);

  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(subtitle, 18, y + 5);
    return y + 9;
  }
  return y + 5.5;
}

/** Generates the full A4 Season Report PDF with executive KPIs, Season + Overall Real Dues, and full ledgers. */
export function generateSeasonReportPdf(backup: FullBackupPayload, season: Season): jsPDF {
  const data = computeSeasonReportData(backup, season);
  const { settings, summary } = data;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedAt = new Date().toLocaleString('en-IN');

  // Top Header Band
  let y = 12;
  if (settings.logo) {
    try {
      const fmt = /^data:image\/jpe?g/i.test(settings.logo) ? 'JPEG' : 'PNG';
      doc.addImage(settings.logo, fmt, 14, y, 18, 18);
    } catch {
      // skip invalid logo
    }
  }
  const textX = settings.logo ? 36 : 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(settings.shop_name || 'Krishi Bandhu', textX, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const metaParts: string[] = [];
  if (settings.owner_name) metaParts.push(settings.owner_name);
  if (settings.phone) metaParts.push(`Ph: ${settings.phone}`);
  if (settings.license) metaParts.push(`Lic: ${settings.license}`);
  if (metaParts.length) doc.text(metaParts.join('  |  '), textX, y + 10.5);
  if (settings.address) {
    const addr = doc.splitTextToSize(settings.address, 115) as string[];
    doc.text(addr[0] || '', textX, y + 14.5);
  }

  // Right-aligned Season Badge Box
  doc.setFillColor(21, 128, 61);
  doc.roundedRect(142, y, 54, 18, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(209, 250, 229);
  doc.text('SEASON REPORT', 169, y + 5, { align: 'center' });
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  const badgeName = season.name.length > 20 ? season.name.slice(0, 19) + '...' : season.name;
  doc.text(badgeName, 169, y + 11, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(220, 252, 231);
  const dateRange = `${fmtDate(season.started_at)} - ${season.ended_at ? fmtDate(season.ended_at) : 'Active'}`;
  doc.text(dateRange, 169, y + 15.5, { align: 'center' });

  y += 22;
  doc.setDrawColor(21, 128, 61);
  doc.setLineWidth(0.6);
  doc.line(14, y, 196, y);
  y += 5;

  // Subtitle meta line
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Status: ${season.status === 'active' ? 'Active Season' : 'Ended Season'}   |   Generated: ${generatedAt}`,
    14,
    y
  );
  if (season.notes) {
    doc.text(`Notes: ${season.notes.slice(0, 65)}`, 196, y, { align: 'right' });
  }
  y += 5.5;

  // Executive KPI Grid (2 rows x 4 cards)
  const kpiCards: { label: string; value: string; sub?: string; tone: [number, number, number] }[] = [
    { label: 'Total Sales (Season)', value: rs(summary.totalSales), sub: `${data.invoices.length} invoices`, tone: [15, 23, 42] },
    { label: 'Sales Collected', value: rs(summary.totalCollected), sub: `Bills ${rs(summary.invoicePaid)} + Pay ${rs(summary.extraCustomerPaid)}`, tone: [21, 128, 61] },
    { label: 'Season Sales Due', value: rs(summary.seasonSalesDue), sub: `Overall Real: ${rs(summary.overallCustomerDueTotal)}`, tone: summary.seasonSalesDue > 0 ? [185, 28, 28] : [21, 128, 61] },
    { label: 'Total Purchases', value: rs(summary.totalPurchases), sub: `${data.supplierInvoices.length} bills`, tone: [15, 23, 42] },
    { label: 'Purchases Paid', value: rs(summary.totalSupplierPaid), sub: `Bills ${rs(summary.billPaid)} + Pay ${rs(summary.extraSupplierPaid)}`, tone: [15, 118, 110] },
    { label: 'Season Purchase Due', value: rs(summary.seasonPurchaseDue), sub: `Overall Real: ${rs(summary.overallSupplierDueTotal)}`, tone: summary.seasonPurchaseDue > 0 ? [180, 83, 9] : [21, 128, 61] },
    { label: 'Returns & Expenses', value: rs(summary.totalReturns + summary.totalExpenses), sub: `Ret ${rs(summary.totalReturns)} | Exp ${rs(summary.totalExpenses)}`, tone: [71, 85, 105] },
    { label: 'Net Cashflow', value: rs(summary.netCashflow), sub: 'Collected - Paid - Expenses', tone: summary.netCashflow >= 0 ? [21, 128, 61] : [185, 28, 28] },
  ];

  const cardW = (182 - 3 * 3) / 4;
  const cardH = 16;
  kpiCards.forEach((card, idx) => {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const cx = 14 + col * (cardW + 3);
    const cy = y + row * (cardH + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.roundedRect(cx, cy, cardW, cardH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, cx + 2.5, cy + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(card.tone[0], card.tone[1], card.tone[2]);
    doc.text(card.value, cx + 2.5, cy + 10.2);

    if (card.sub) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.7);
      doc.setTextColor(100, 116, 139);
      doc.text(card.sub, cx + 2.5, cy + 14.1, { maxWidth: cardW - 4 });
    }
  });
  y += cardH * 2 + 11;

  // 1. Customer Dues (Season Activity)
  const custDueCount = data.customerRows.filter((r) => r.seasonDue > 0 || r.overallDue > 0).length;
  y = drawSectionHeading(
    doc,
    `1. Customer Dues & Accounts in This Season (${data.customerRows.length})`,
    y,
    `${custDueCount} customer(s) with pending due  |  Shows both Season Due and Overall Real Khata Due`
  );
  if (data.customerRows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No customer activity recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    const sumBought = round2(data.customerRows.reduce((s, r) => s + r.seasonBought, 0));
    const sumPaid = round2(data.customerRows.reduce((s, r) => s + r.seasonPaid, 0));
    const sumSeasonDue = round2(data.customerRows.reduce((s, r) => s + r.seasonDue, 0));
    const sumOverallDue = round2(data.customerRows.reduce((s, r) => s + r.overallDue, 0));

    autoTable(doc, {
      startY: y,
      head: [['Customer', 'Phone', 'Bills', 'Season Billed', 'Season Paid', 'Season Due', 'Overall Real Due']],
      body: data.customerRows.map((r) => [
        r.customer.name,
        r.customer.phone || '-',
        String(r.invoiceCount),
        rs(r.seasonBought),
        rs(r.seasonPaid),
        rs(r.seasonDue),
        rs(r.overallDue),
      ]),
      foot: [['TOTAL (Season Active Customers)', '', String(data.customerRows.reduce((s, r) => s + r.invoiceCount, 0)), rs(sumBought), rs(sumPaid), rs(sumSeasonDue), rs(sumOverallDue)]],
      theme: 'grid',
      headStyles: { fillColor: [21, 128, 61], textColor: 255, fontSize: 7.4, fontStyle: 'bold' },
      bodyStyles: { fontSize: 7.2, textColor: [15, 23, 42] },
      footStyles: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontSize: 7.3, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 44 },
        1: { cellWidth: 24 },
        2: { cellWidth: 12, halign: 'center' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
        6: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 5) {
          const row = data.customerRows[hookData.row.index];
          if (row && row.seasonDue > 0) hookData.cell.styles.textColor = [185, 28, 28];
        }
        if (hookData.section === 'body' && hookData.column.index === 6) {
          const row = data.customerRows[hookData.row.index];
          if (row && row.overallDue > 0) hookData.cell.styles.textColor = [180, 83, 9];
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // Carryover customers (no activity in this season, but Overall Real Due > 0)
  if (data.otherCustomersWithDue.length > 0) {
    y = drawSectionHeading(
      doc,
      `1b. Other Customers with Pending Real Due (${data.otherCustomersWithDue.length})`,
      y,
      'No transactions in this season, listed so carryover khata dues are not missed'
    );
    const sumCarry = round2(data.otherCustomersWithDue.reduce((s, r) => s + r.overallDue, 0));
    autoTable(doc, {
      startY: y,
      head: [['Customer', 'Phone', 'Address', 'Overall Real Due']],
      body: data.otherCustomersWithDue.map((r) => [
        r.customer.name,
        r.customer.phone || '-',
        r.customer.address || '-',
        rs(r.overallDue),
      ]),
      foot: [['TOTAL CARRYOVER DUE', '', '', rs(sumCarry)]],
      theme: 'grid',
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7.1 },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold', textColor: [185, 28, 28] } },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 2. Supplier Dues (Season Activity)
  y = drawSectionHeading(
    doc,
    `2. Supplier Dues & Purchases in This Season (${data.supplierRows.length})`,
    y,
    'Shows both Season Purchase Due and Overall Real Supplier Due (including opening balance)'
  );
  if (data.supplierRows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No supplier activity recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    const sumPur = round2(data.supplierRows.reduce((s, r) => s + r.seasonPurchased, 0));
    const sumSPaid = round2(data.supplierRows.reduce((s, r) => s + r.seasonPaid, 0));
    const sumSDue = round2(data.supplierRows.reduce((s, r) => s + r.seasonDue, 0));
    const sumOverallSDue = round2(data.supplierRows.reduce((s, r) => s + r.overallDue, 0));

    autoTable(doc, {
      startY: y,
      head: [['Supplier', 'Phone', 'Bills', 'Season Purchased', 'Season Paid', 'Season Due', 'Overall Real Due']],
      body: data.supplierRows.map((r) => [
        r.supplier.name,
        r.supplier.phone || '-',
        String(r.billCount),
        rs(r.seasonPurchased),
        rs(r.seasonPaid),
        rs(r.seasonDue),
        rs(r.overallDue),
      ]),
      foot: [['TOTAL (Season Active Suppliers)', '', String(data.supplierRows.reduce((s, r) => s + r.billCount, 0)), rs(sumPur), rs(sumSPaid), rs(sumSDue), rs(sumOverallSDue)]],
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 7.4, fontStyle: 'bold' },
      bodyStyles: { fontSize: 7.2 },
      footStyles: { fillColor: [240, 253, 250], textColor: [19, 78, 74], fontSize: 7.3, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 44 },
        1: { cellWidth: 24 },
        2: { cellWidth: 12, halign: 'center' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
        6: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 5) {
          const row = data.supplierRows[hookData.row.index];
          if (row && row.seasonDue > 0) hookData.cell.styles.textColor = [180, 83, 9];
        }
        if (hookData.section === 'body' && hookData.column.index === 6) {
          const row = data.supplierRows[hookData.row.index];
          if (row && row.overallDue > 0) hookData.cell.styles.textColor = [185, 28, 28];
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  if (data.otherSuppliersWithDue.length > 0) {
    y = drawSectionHeading(
      doc,
      `2b. Other Suppliers with Pending Real Due (${data.otherSuppliersWithDue.length})`,
      y,
      'No bills/payments in this season, listed so carryover payables are visible'
    );
    const sumSupCarry = round2(data.otherSuppliersWithDue.reduce((s, r) => s + r.overallDue, 0));
    autoTable(doc, {
      startY: y,
      head: [['Supplier', 'Phone', 'GST / Note', 'Overall Real Due']],
      body: data.otherSuppliersWithDue.map((r) => [
        r.supplier.name,
        r.supplier.phone || '-',
        r.supplier.gst || r.supplier.category || '-',
        rs(r.overallDue),
      ]),
      foot: [['TOTAL CARRYOVER PAYABLE', '', '', rs(sumSupCarry)]],
      theme: 'grid',
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7.1 },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold', textColor: [185, 28, 28] } },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 3. All Season Sales Invoices
  y = drawSectionHeading(doc, `3. All Season Sales Invoices (${data.invoices.length})`, y);
  if (data.invoices.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No invoices in this season.', 16, y + 2);
    y += 9;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['Invoice #', 'Date', 'Customer', 'Total', 'Paid', 'Due', 'Status']],
      body: data.invoices.map((inv) => {
        const cust = inv.customer_id ? data.customersById.get(inv.customer_id)?.name || 'Unknown' : 'Walk-in';
        const due = Number(inv.due || 0);
        const status = due <= 0 ? 'PAID' : Number(inv.paid || 0) > 0 ? 'PARTIAL' : 'UNPAID';
        return [
          inv.invoice_no,
          fmtDate(inv.invoice_date),
          cust,
          rs(inv.total),
          rs(inv.paid),
          rs(inv.due),
          status,
        ];
      }),
      foot: [[
        'TOTAL',
        '',
        `${data.invoices.length} invoice(s)`,
        rs(summary.totalSales),
        rs(summary.invoicePaid),
        rs(round2(data.invoices.reduce((s, i) => s + Number(i.due || 0), 0))),
        '',
      ]],
      theme: 'striped',
      headStyles: { fillColor: [21, 128, 61], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7 },
      footStyles: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: {
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'center', fontStyle: 'bold' },
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index === 6) {
          const val = String(hookData.cell.raw);
          if (val === 'PAID') hookData.cell.styles.textColor = [21, 128, 61];
          else if (val === 'PARTIAL') hookData.cell.styles.textColor = [180, 83, 9];
          else hookData.cell.styles.textColor = [185, 28, 28];
        }
      },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 4. All Season Customer Payments
  y = drawSectionHeading(doc, `4. Customer Payments Received in This Season (${data.payments.length})`, y);
  if (data.payments.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No separate customer payments recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Customer', 'Mode', 'Amount', 'Notes']],
      body: data.payments.map((p) => [
        fmtDate(p.payment_date),
        data.customersById.get(p.customer_id)?.name || 'Unknown',
        String(p.mode || '').toUpperCase(),
        rs(p.amount),
        p.notes || '-',
      ]),
      foot: [['TOTAL', `${data.payments.length} payment(s)`, '', rs(summary.extraCustomerPaid), '']],
      theme: 'striped',
      headStyles: { fillColor: [21, 128, 61], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7 },
      footStyles: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 5. All Season Purchase Bills
  y = drawSectionHeading(doc, `5. Purchase Bills in This Season (${data.supplierInvoices.length})`, y);
  if (data.supplierInvoices.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No purchase bills recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['Bill #', 'Date', 'Supplier', 'Total', 'Paid', 'Due', 'Notes']],
      body: data.supplierInvoices.map((b) => {
        const due = Math.max(0, round2(Number(b.total || 0) - Number(b.paid || 0)));
        return [
          b.bill_no || '-',
          fmtDate(b.bill_date),
          data.suppliersById.get(b.supplier_id)?.name || 'Unknown',
          rs(b.total),
          rs(b.paid),
          rs(due),
          b.notes || '-',
        ];
      }),
      foot: [[
        'TOTAL',
        '',
        `${data.supplierInvoices.length} bill(s)`,
        rs(summary.totalPurchases),
        rs(summary.billPaid),
        rs(Math.max(0, round2(summary.totalPurchases - summary.billPaid))),
        '',
      ]],
      theme: 'striped',
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7 },
      footStyles: { fillColor: [240, 253, 250], textColor: [19, 78, 74], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 6. Supplier Payments
  y = drawSectionHeading(doc, `6. Supplier Payments in This Season (${data.supplierPayments.length})`, y);
  if (data.supplierPayments.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No separate supplier payments recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Supplier', 'Mode', 'Amount', 'Notes']],
      body: data.supplierPayments.map((p) => [
        fmtDate(p.payment_date),
        data.suppliersById.get(p.supplier_id)?.name || 'Unknown',
        String(p.mode || '').toUpperCase(),
        rs(p.amount),
        p.notes || '-',
      ]),
      foot: [['TOTAL', `${data.supplierPayments.length} payment(s)`, '', rs(summary.extraSupplierPaid), '']],
      theme: 'striped',
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7 },
      footStyles: { fillColor: [240, 253, 250], textColor: [19, 78, 74], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 7. Returns
  y = drawSectionHeading(doc, `7. Returns in This Season (${data.returns.length})`, y);
  if (data.returns.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No returns recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Customer', 'Product', 'Qty', 'Amount', 'Reason']],
      body: data.returns.map((r) => [
        fmtDate(r.return_date),
        r.customer_id ? data.customersById.get(r.customer_id)?.name || 'Unknown' : 'Walk-in',
        r.product_name || '-',
        formatInvoiceQty(r.qty, r.unit),
        rs(r.amount),
        r.reason || '-',
      ]),
      foot: [['TOTAL', '', '', '', rs(summary.totalReturns), '']],
      theme: 'striped',
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7 },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y) + 7;
  }

  // 8. Expenses
  y = drawSectionHeading(doc, `8. Shop Expenses in This Season (${data.expenses.length})`, y);
  if (data.expenses.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('No expenses recorded in this season.', 16, y + 2);
    y += 9;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Category', 'Amount', 'Notes']],
      body: data.expenses.map((e) => [
        fmtDate(e.expense_date),
        e.category || 'General',
        rs(e.amount),
        e.notes || '-',
      ]),
      foot: [['TOTAL', `${data.expenses.length} entry(s)`, rs(summary.totalExpenses), '']],
      theme: 'striped',
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 7.4 },
      bodyStyles: { fontSize: 7 },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 7.2, fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
  }

  // Stamp footer + page numbers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(14, 286, 196, 286);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(`${settings.shop_name || 'Krishi Bandhu'} · ${season.name} Season Report · ${generatedAt}`, 14, 291);
    doc.text(`Page ${p} of ${totalPages}`, 196, 291, { align: 'right' });
  }

  return doc;
}

/** Downloads both the season-only JSON backup and the full season PDF report in one click. */
export async function downloadSeasonBackupAndReport(
  backup: FullBackupPayload,
  season: Season
): Promise<{ jsonFile: string; pdfFile: string; invoiceCount: number; purchaseCount: number }> {
  const dateTag = todayStr();
  const slug = safeFileSlug(season.name);
  const jsonFile = `krishi-bandhu-season-${slug}-${dateTag}.json`;
  const pdfFile = `krishi-bandhu-season-${slug}-report-${dateTag}.pdf`;

  const seasonJson = buildSeasonBackupJson(backup, season);
  const jsonBlob = new Blob([JSON.stringify(seasonJson, null, 2)], { type: 'application/json' });
  triggerBlobDownload(jsonBlob, jsonFile);

  // Brief gap so browsers treat both files as distinct downloads
  await new Promise((resolve) => setTimeout(resolve, 260));

  const doc = generateSeasonReportPdf(backup, season);
  const pdfBlob = doc.output('blob');
  triggerBlobDownload(pdfBlob, pdfFile);

  return {
    jsonFile,
    pdfFile,
    invoiceCount: seasonJson.invoices.length,
    purchaseCount: seasonJson.supplier_invoices.length,
  };
}
