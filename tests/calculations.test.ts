import { describe, expect, it } from 'vitest';
import {
  allocateFifoCost,
  checkStockAvailability,
  computeAnalyticsData,
  computeCustomerRating,
  computeCustomerStatement,
  computeDashboardSummary,
  computeDualUnitCost,
  computeExpensesSummary,
  computeInventorySummary,
  computeInvoiceMargin,
  computeInvoiceTotals,
  computeItemizedPurchaseTotals,
  computeMarginReport,
  computeNextInvoiceNo,
  computePnL,
  computePurchaseBillTotals,
  computePurchaseLineItem,
  computeRangeReport,
  computeRestockNewStock,
  computeReturnBaseQty,
  computeSeedsDashboard,
  computeShopHealth,
  computeSupplierTotals,
  enrichProduct,
  evaluateCalculatorExpression,
  getOverdue30,
  isLowStock,
  isOutOfStock,
  lineDeductBaseQty,
  resolveDateRange,
  resolvePreviousRange,
} from '../server/calculations.ts';
import type {
  Customer,
  Expense,
  Invoice,
  InvoiceItem,
  Payment,
  Product,
  ReturnRecord,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
} from '../src/shared/types.ts';

const dualProduct: Product = {
  id: 'p-1',
  name: 'Urea Fertilizer',
  category: 'Fertilizer',
  dual: true,
  unit: null,
  price: null,
  base_unit: 'kg',
  pack_unit: 'bag',
  pack_size: 50,
  price_base: 7,
  price_pack: 300,
  cost: 5,
  stock: 150,
  low_stock_alert: 50,
  primary_unit: 'pack_unit',
};

const seedProduct: Product = {
  id: 'p-2',
  name: 'Paddy Seed HYV',
  category: 'Seed',
  dual: false,
  unit: 'kg',
  price: 120,
  base_unit: null,
  pack_unit: null,
  pack_size: null,
  price_base: 0,
  price_pack: 0,
  cost: 80,
  stock: 20,
  low_stock_alert: 25,
  primary_unit: 'base_unit',
};

const outProduct: Product = {
  id: 'p-3',
  name: 'Neem Oil',
  category: 'Insecticide',
  dual: false,
  unit: 'bottle',
  price: 250,
  base_unit: null,
  pack_unit: null,
  pack_size: null,
  price_base: 0,
  price_pack: 0,
  cost: 180,
  stock: 0,
  low_stock_alert: 5,
  primary_unit: 'base_unit',
};

const customerA: Customer = {
  id: 'c-1',
  name: 'Ramesh Mondal',
  phone: '9876543210',
  address: 'Belda',
  joined_date: '2026-01-10',
  tx_time: '',
  share_token: 'tok-a',
  total_bought: 1000,
  total_paid: 400,
  due: 600,
  rating: 1,
};

describe('Product & Inventory Calculations', () => {
  it('computes base deduction quantity for single and dual unit lines', () => {
    expect(
      lineDeductBaseQty({ dual: true, unit: 'bag', pack_unit: 'bag', pack_size: 50, qty: 2 })
    ).toBe(100);
    expect(
      lineDeductBaseQty({ dual: true, unit: 'kg', pack_unit: 'bag', pack_size: 50, qty: 12.5 })
    ).toBe(12.5);
    expect(
      lineDeductBaseQty({ dual: false, unit: 'kg', pack_unit: null, pack_size: null, qty: 5 })
    ).toBe(5);
  });

  it('detects low and out-of-stock states correctly', () => {
    expect(isLowStock(dualProduct)).toBe(false);
    expect(isLowStock(seedProduct)).toBe(true);
    expect(isOutOfStock(seedProduct)).toBe(false);
    expect(isOutOfStock(outProduct)).toBe(true);
  });

  it('enriches dual-unit products with display labels and values', () => {
    const enriched = enrichProduct(dualProduct);
    expect(enriched.status).toBe('OK');
    expect(enriched.costValue).toBe(750);
    expect(enriched.retailValue).toBe(1050);
    expect(enriched.display.primary).toBe('3 bags');
    expect(enriched.display.secondary).toBe('150 kg');
  });

  it('syncs dual-unit cost with 4-decimal precision', () => {
    expect(computeDualUnitCost({ packSize: 1000, costPack: 62 })).toEqual({
      costBase: 0.062,
      costPack: 62,
    });
    expect(computeDualUnitCost({ packSize: 50, costBase: 5.5 })).toEqual({
      costBase: 5.5,
      costPack: 275,
    });
    expect(() => computeDualUnitCost({ packSize: 0, costPack: 100 })).toThrow();
  });

  it('computes inventory summary accurately', () => {
    const sum = computeInventorySummary([dualProduct, seedProduct, outProduct]);
    expect(sum.totalCostValue).toBe(750 + 1600);
    expect(sum.totalRetailValue).toBe(1050 + 2400);
    expect(sum.lowStockCount).toBe(2);
    expect(sum.outOfStockCount).toBe(1);
  });

  it('computes restock new stock for both pack and base units', () => {
    expect(computeRestockNewStock({ product: dualProduct, qty: 2, addType: 'pack' })).toEqual({
      addedBaseQty: 100,
      newStock: 250,
    });
    expect(computeRestockNewStock({ product: dualProduct, qty: 15, addType: 'base' })).toEqual({
      addedBaseQty: 15,
      newStock: 165,
    });
  });

  it('checks stock availability and reports deficit', () => {
    expect(
      checkStockAvailability([dualProduct], [
        { product_id: 'p-1', dual: true, unit: 'bag', pack_unit: 'bag', pack_size: 50, qty: 3 },
      ])
    ).toEqual({ ok: true });

    const fail = checkStockAvailability([dualProduct], [
      { product_id: 'p-1', dual: true, unit: 'bag', pack_unit: 'bag', pack_size: 50, qty: 4 },
    ]);
    expect(fail.ok).toBe(false);
    if (!fail.ok) {
      expect(fail.need).toBe(200);
      expect(fail.available).toBe(150);
    }
  });
});

describe('Customer & Ledger Calculations', () => {
  it('computes customer rating with overdue penalties', () => {
    expect(computeCustomerRating(0, 0, 0)).toBe(5);
    expect(computeCustomerRating(1000, 1000, 0)).toBe(5);
    expect(computeCustomerRating(1000, 600, 400)).toBe(2.2); // 3.0 - 0.8
    expect(computeCustomerRating(1000, 400, 600)).toBe(1); // clamped at 1
  });

  it('builds chronological customer statement with running balance', () => {
    const invs: Invoice[] = [
      {
        id: 'i-1', invoice_no: 'KB-0001', customer_id: 'c-1',
        subtotal: 500, discount: 0, total: 500, paid: 0, due: 500,
        notes: '', invoice_date: '2026-03-01', tx_time: '',
      },
      {
        id: 'i-2', invoice_no: 'KB-0002', customer_id: 'c-1',
        subtotal: 300, discount: 0, total: 300, paid: 0, due: 300,
        notes: '', invoice_date: '2026-03-10', tx_time: '',
      },
    ];
    const pays: Payment[] = [
      {
        id: 'pay-1', customer_id: 'c-1', amount: 200, mode: 'cash',
        notes: '', payment_date: '2026-03-05', tx_time: '',
      },
    ];
    const stmt = computeCustomerStatement(invs, pays);
    expect(stmt.map((s) => s.balance)).toEqual([500, 300, 600]);
  });

  it('identifies overdue invoices 30+ days old', () => {
    const invs: Invoice[] = [
      {
        id: 'i-old', invoice_no: 'KB-0001', customer_id: 'c-1',
        subtotal: 400, discount: 0, total: 400, paid: 100, due: 300,
        notes: '', invoice_date: '2026-01-01', tx_time: '',
      },
      {
        id: 'i-new', invoice_no: 'KB-0002', customer_id: 'c-1',
        subtotal: 200, discount: 0, total: 200, paid: 0, due: 200,
        notes: '', invoice_date: '2026-03-20', tx_time: '',
      },
    ];
    const res = getOverdue30(invs, [customerA], '2026-04-01');
    expect(res.total).toBe(300);
    expect(res.list).toHaveLength(1);
    expect(res.list[0].ageDays).toBe(90);
    expect(res.list[0].customerName).toBe('Ramesh Mondal');
  });
});

describe('Invoices, Returns & Suppliers', () => {
  it('generates next sequential invoice number skipping OLD- and RET- prefixes', () => {
    expect(computeNextInvoiceNo([])).toBe('KB-0001');
    expect(
      computeNextInvoiceNo([
        { invoice_no: 'KB-0009' },
        { invoice_no: 'KB-0042' },
        { invoice_no: 'OLD-999999' },
        { invoice_no: 'RET-888888' },
      ])
    ).toBe('KB-0043');
  });

  it('computes invoice totals accurately', () => {
    const res = computeInvoiceTotals(
      [
        { qty: 2, price: 300 },
        { qty: 1.5, price: 100 },
      ],
      50,
      400
    );
    expect(res).toEqual({
      lineTotals: [600, 150],
      subtotal: 750,
      discount: 50,
      total: 700,
      paid: 400,
      due: 300,
    });
  });

  it('computes return base quantity for pack and base units', () => {
    expect(computeReturnBaseQty(dualProduct, 2, 'bag')).toBe(100);
    expect(computeReturnBaseQty(dualProduct, 5, 'kg')).toBe(5);
    expect(computeReturnBaseQty(seedProduct, 3, 'kg')).toBe(3);
  });

  it('computes supplier totals including opening balance, bills, and extra payments', () => {
    const sup: Supplier = {
      id: 's-1', name: 'IFFCO Depot', shop_name: '', phone: '', email: '', address: '',
      gst: '', category: 'Fertilizer', notes: '', opening_balance: 500, joined_date: '2026-01-01', tx_time: '',
    };
    const bills: SupplierInvoice[] = [
      {
        id: 'b-1', supplier_id: 's-1', bill_no: 'B1', bill_date: '2026-02-01',
        tx_time: '', subtotal: 2000, discount: 100, total: 1900, paid: 900, notes: '',
      },
    ];
    const pays: SupplierPayment[] = [
      { id: 'sp-1', supplier_id: 's-1', amount: 400, mode: 'upi', notes: '', payment_date: '2026-02-10', tx_time: '' },
    ];
    expect(computeSupplierTotals(sup, bills, pays)).toEqual({
      total_purchase: 1900,
      bill_paid: 900,
      extra_paid: 400,
      total_paid: 1300,
      opening: 500,
      total_due: 1100,
    });
  });

  it('computes purchase bill totals', () => {
    expect(computePurchaseBillTotals(1000, 150, 500)).toEqual({
      subtotal: 1000,
      discount: 150,
      total: 850,
      paid: 500,
      balance: 350,
    });
  });
});

describe('Dashboards, P&L, Margin, Seeds & Shop Health', () => {
  const sampleInvoices: Invoice[] = [
    {
      id: 'i-1', invoice_no: 'KB-0001', customer_id: 'c-1',
      subtotal: 600, discount: 60, total: 540, paid: 240, due: 300,
      notes: '', invoice_date: '2026-03-10', tx_time: '',
    },
    {
      id: 'i-old', invoice_no: 'OLD-123456', customer_id: 'c-1',
      subtotal: 200, discount: 0, total: 200, paid: 0, due: 200,
      notes: '', invoice_date: '2026-03-01', tx_time: '',
    },
  ];
  const sampleItems: InvoiceItem[] = [
    {
      id: 'it-1', invoice_id: 'i-1', product_id: 'p-1', product_name: 'Urea Fertilizer',
      dual: true, base_unit: 'kg', pack_unit: 'bag', pack_size: 50,
      price_base: 7, price_pack: 300, unit: 'bag', qty: 1, price: 300, total: 300,
    },
    {
      id: 'it-2', invoice_id: 'i-1', product_id: 'p-2', product_name: 'Paddy Seed HYV',
      dual: false, base_unit: null, pack_unit: null, pack_size: null,
      price_base: 0, price_pack: 0, unit: 'kg', qty: 2.5, price: 120, total: 300,
    },
    // Orphaned item whose invoice was deleted — must be excluded from Seeds dashboard!
    {
      id: 'it-orphan', invoice_id: 'deleted-inv', product_id: 'p-2', product_name: 'Paddy Seed HYV',
      dual: false, base_unit: null, pack_unit: null, pack_size: null,
      price_base: 0, price_pack: 0, unit: 'kg', qty: 10, price: 120, total: 1200,
    },
  ];

  it('computes invoice margin distributing discounts proportionally', () => {
    const m = computeInvoiceMargin(sampleInvoices[0], sampleItems, [dualProduct, seedProduct]);
    // Subtotal 600, total 540 -> factor 0.9
    // Urea: netRev 270, cost 50*5=250, profit 20
    // Seed: netRev 270, cost 2.5*80=200, profit 70
    expect(m.revenue).toBe(540);
    expect(m.totalCost).toBe(450);
    expect(m.profit).toBe(90);
    expect(m.margin).toBeCloseTo(16.67, 2);
    expect(m.items[0].netRevenue).toBe(270);
    expect(m.items[1].profit).toBe(70);
  });

  it('excludes OLD- and RET- invoices from margin report', () => {
    const report = computeMarginReport({
      invoices: sampleInvoices,
      invoiceItems: sampleItems,
      products: [dualProduct, seedProduct],
      customers: [customerA],
      from: '2026-03-01',
      to: '2026-03-31',
    });
    expect(report.invoiceCount).toBe(1);
    expect(report.rows[0].invoice.invoice_no).toBe('KB-0001');
  });

  it('computes P&L summary', () => {
    const pnl = computePnL(sampleInvoices, sampleItems, [dualProduct, seedProduct], '2026-03-01', '2026-03-31');
    expect(pnl.totalRevenue).toBe(600);
    expect(pnl.totalCost).toBe(450);
    expect(pnl.profit).toBe(150);
    expect(pnl.margin).toBe(25);
  });

  it('computes seeds dashboard ignoring orphaned items from deleted invoices', () => {
    const seeds = computeSeedsDashboard([dualProduct, seedProduct], sampleInvoices, sampleItems);
    expect(seeds.soldItemsCount).toBe(1);
    expect(seeds.totalRevenue).toBe(300);
    expect(seeds.totalCost).toBe(200);
    expect(seeds.totalProfit).toBe(100);
    expect(seeds.totalStockCost).toBe(1600);
  });

  it('computes shop health metrics with optional supplier due deduction', () => {
    const returns: ReturnRecord[] = [
      {
        id: 'r-1', invoice_id: 'i-1', customer_id: 'c-1', product_id: 'p-2',
        product_name: 'Paddy Seed HYV', unit: 'kg', qty: 0.5, base_qty: 0.5,
        amount: 60, reason: 'Damaged', return_date: '2026-03-12', tx_time: '',
      },
    ];
    const expenses: Expense[] = [
      { id: 'e-1', category: 'Electricity', amount: 100, notes: '', expense_date: '2026-03-15', tx_time: '' },
    ];
    const sup: Supplier = {
      id: 's-1', name: 'Sup A', shop_name: '', phone: '', email: '', address: '',
      gst: '', category: 'Fertilizer', notes: '', opening_balance: 0, joined_date: '2026-01-01', tx_time: '',
    };
    const supBills: SupplierInvoice[] = [
      {
        id: 'b-1', supplier_id: 's-1', bill_no: 'B1', bill_date: '2026-03-02',
        tx_time: '', subtotal: 500, discount: 0, total: 500, paid: 200, notes: '',
      },
    ];
    const withDue = computeShopHealth(
      {
        customers: [customerA], products: [dualProduct], invoices: sampleInvoices,
        returns, suppliers: [sup], supplierInvoices: supBills, supplierPayments: [], expenses,
      },
      'custom', '2026-03-01', '2026-03-31', true
    );
    // netSales: 740 - 60 = 680; purchases: 500; stockValue: 150*7=1050; expenses: 100; supDue: 300
    expect(withDue.current.netSales).toBe(680);
    expect(withDue.current.stockValue).toBe(1050);
    expect(withDue.current.profit).toBe(680 - 500 + 1050 - 100 - 300);

    const withoutDue = computeShopHealth(
      {
        customers: [customerA], products: [dualProduct], invoices: sampleInvoices,
        returns, suppliers: [sup], supplierInvoices: supBills, supplierPayments: [], expenses,
      },
      'custom', '2026-03-01', '2026-03-31', false
    );
    expect(withoutDue.current.profit).toBe(680 - 500 + 1050 - 100);
  });

  it('computes dashboard, analytics, range reports, and expenses summary', () => {
    const dash = computeDashboardSummary({
      customers: [customerA],
      products: [dualProduct, seedProduct, outProduct],
      invoices: sampleInvoices,
      suppliers: [],
      supplierInvoices: [],
      supplierPayments: [],
      today: '2026-03-10',
    });
    expect(dash.totalSales).toBe(740);
    expect(dash.todaySales).toBe(540);
    expect(dash.lowStockCount).toBe(2);
    expect(dash.monthlyLabels).toHaveLength(12);
    expect(dash.trends['8w'].labels).toHaveLength(8);
    expect(dash.trends['12m'].labels).toHaveLength(12);
    expect(dash.trends['3y'].labels).toHaveLength(12);
    expect(dash.trends['8w'].total).toBeGreaterThanOrEqual(540);
    expect(dash.trends['12m'].total).toBe(740);
    expect(dash.trends['3y'].total).toBe(740);
    expect(dash.trends['12m'].peakValue).toBe(740);
    expect(dash.trends['12m'].average).toBe(61.67);

    const analytics = computeAnalyticsData(sampleInvoices, []);
    expect(analytics.totalSales).toBe(740);
    expect(analytics.dueTotal).toBe(500);

    const range = computeRangeReport(
      { customers: [customerA], invoices: sampleInvoices, payments: [], suppliers: [], supplierInvoices: [] },
      '2026-03-01',
      '2026-03-31'
    );
    expect(range.totalSales).toBe(740);

    const exp = computeExpensesSummary(
      [
        { id: '1', category: 'Rent', amount: 500, notes: '', expense_date: '2026-03-05', tx_time: '' },
        { id: '2', category: 'Rent', amount: 500, notes: '', expense_date: '2026-02-05', tx_time: '' },
      ],
      '2026-03-01',
      '2026-03-31'
    );
    expect(exp.total).toBe(500);
    expect(exp.expenses).toHaveLength(1);
  });

  it('resolves date range presets and previous comparison windows', () => {
    expect(resolveDateRange('today', undefined, undefined, '2026-03-15')).toEqual({
      from: '2026-03-15',
      to: '2026-03-15',
    });
    expect(resolveDateRange('month', undefined, undefined, '2026-03-15')).toEqual({
      from: '2026-03-01',
      to: '2026-03-15',
    });
    expect(resolvePreviousRange('all', '0000-01-01', '9999-12-31')).toBeNull();
    expect(resolvePreviousRange('today', '2026-03-15', '2026-03-15')).toEqual({
      from: '2026-03-14',
      to: '2026-03-14',
    });
  });
});

describe('Safe Calculator Evaluator', () => {
  it('evaluates valid arithmetic expressions with precedence and parentheses', () => {
    expect(evaluateCalculatorExpression('2 + 3 * 4')).toBe(14);
    expect(evaluateCalculatorExpression('(2 + 3) * 4')).toBe(20);
    expect(evaluateCalculatorExpression('100 / 8')).toBe(12.5);
    expect(evaluateCalculatorExpression('-5 + 12.5')).toBe(7.5);
  });

  it('rejects division by zero and unsafe characters', () => {
    expect(() => evaluateCalculatorExpression('10 / 0')).toThrow('Division by zero');
    expect(() => evaluateCalculatorExpression('alert(1)')).toThrow('Invalid characters');
    expect(() => evaluateCalculatorExpression('2 + (3')).toThrow('Unmatched parenthesis');
  });
});

describe('Itemized Purchase Bills & FIFO Cost History', () => {
  it('converts dual-unit purchase bill lines to base stock qty and 4-decimal cost', () => {
    const line = computePurchaseLineItem({
      dual: true,
      unit: 'bag',
      packUnit: 'bag',
      packSize: 50,
      qty: 3,
      rate: 257,
    });
    expect(line.baseQty).toBe(150);
    expect(line.costPerBase).toBe(5.14);
    expect(line.total).toBe(771);

    const bill = computeItemizedPurchaseTotals(
      [
        { dual: true, unit: 'bag', packUnit: 'bag', packSize: 50, qty: 2, rate: 257 },
        { dual: false, unit: 'kg', qty: 10, rate: 45 },
      ],
      64,
      500
    );
    expect(bill.subtotal).toBe(964);
    expect(bill.total).toBe(900);
    expect(bill.paid).toBe(500);
    expect(bill.balance).toBe(400);
  });

  it('allocates oldest FIFO batches first and falls back cleanly for legacy opening stock', () => {
    const res = allocateFifoCost({
      batches: [
        {
          id: 'b2',
          received_date: '2026-03-10',
          created_at: '2026-03-10T10:00:00Z',
          unit_cost: 12,
          qty_remaining: 10,
          source: 'purchase',
        },
        {
          id: 'b1',
          received_date: '2026-03-01',
          created_at: '2026-03-01T10:00:00Z',
          unit_cost: 10,
          qty_remaining: 5,
          source: 'purchase',
        },
      ],
      qtyNeeded: 8,
      fallbackUnitCost: 9,
    });
    expect(res.allocations).toEqual([
      { batch_id: 'b1', qty: 5, unit_cost: 10, source: 'purchase' },
      { batch_id: 'b2', qty: 3, unit_cost: 12, source: 'purchase' },
    ]);
    expect(res.cogsTotal).toBe(86);
    expect(res.weightedCostPerBase).toBe(10.75);
    expect(res.nextActiveUnitCost).toBe(12);
    expect(res.updates).toEqual([
      { id: 'b1', qty_remaining: 0 },
      { id: 'b2', qty_remaining: 7 },
    ]);

    // Legacy uncovered stock gap
    const gap = allocateFifoCost({
      batches: [
        {
          id: 'b1',
          received_date: '2026-03-01',
          created_at: '2026-03-01T10:00:00Z',
          unit_cost: 10,
          qty_remaining: 2,
          source: 'purchase',
        },
      ],
      qtyNeeded: 5,
      fallbackUnitCost: 8,
    });
    expect(gap.cogsTotal).toBe(44); // 2*10 + 3*8
    expect(gap.nextActiveUnitCost).toBeNull();
  });

  it('uses recorded FIFO cogs_total in P&L when available', () => {
    const pnl = computePnL(
      [
        {
          id: 'inv-fifo',
          invoice_no: 'KB-0099',
          customer_id: null,
          subtotal: 200,
          discount: 0,
          total: 200,
          paid: 200,
          due: 0,
          notes: '',
          invoice_date: '2026-03-10',
          tx_time: '',
        },
      ],
      [
        {
          id: 'it-1',
          invoice_id: 'inv-fifo',
          product_id: dualProduct.id,
          product_name: dualProduct.name,
          dual: true,
          base_unit: 'kg',
          pack_unit: 'bag',
          pack_size: 50,
          price_base: 10,
          price_pack: 500,
          unit: 'kg',
          qty: 10,
          price: 20,
          total: 200,
          cogs_total: 86,
        },
      ],
      [{ ...dualProduct, cost: 15 }],
      '2026-03-01',
      '2026-03-31'
    );
    expect(pnl.totalCost).toBe(86);
    expect(pnl.profit).toBe(114);
  });
});

