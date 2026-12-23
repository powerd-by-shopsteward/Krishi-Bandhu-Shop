import { describe, expect, it } from 'vitest';
import {
  createInvoiceSchema,
  customerSchema,
  expenseSchema,
  loginSchema,
  paymentSchema,
  productSchema,
  restockSchema,
  returnSchema,
} from '../server/validation.ts';

describe('Backend Zod Validation Schemas', () => {
  it('validates login credentials', () => {
    expect(loginSchema.safeParse({ email: 'owner@example.com', password: 'secret' }).success).toBe(true);
    expect(loginSchema.safeParse({ email: 'not-an-email', password: 'secret' }).success).toBe(false);
    expect(loginSchema.safeParse({ email: 'owner@example.com', password: '' }).success).toBe(false);
  });

  it('validates customers and date formats', () => {
    expect(
      customerSchema.safeParse({ name: 'Ramesh', phone: '9876543210', joined_date: '2026-03-01' }).success
    ).toBe(true);
    expect(customerSchema.safeParse({ name: '  ', joined_date: '2026-03-01' }).success).toBe(false);
    expect(customerSchema.safeParse({ name: 'Ramesh', joined_date: '01-03-2026' }).success).toBe(false);
  });

  it('validates products and restock quantities', () => {
    expect(
      productSchema.safeParse({
        name: 'DAP',
        category: 'Fertilizer',
        dual: true,
        base_unit: 'kg',
        pack_unit: 'bag',
        pack_size: 50,
        price_pack: 1350,
      }).success
    ).toBe(true);
    expect(restockSchema.safeParse({ qty: -5, add_type: 'base' }).success).toBe(false);
    expect(restockSchema.safeParse({ qty: 3, add_type: 'pack' }).success).toBe(true);
  });

  it('validates invoices require at least one line item', () => {
    expect(
      createInvoiceSchema.safeParse({ invoice_date: '2026-03-10', discount: 0, paid: 0, lines: [] }).success
    ).toBe(false);
    expect(
      createInvoiceSchema.safeParse({
        invoice_date: '2026-03-10',
        discount: 10,
        paid: 100,
        lines: [{ product_name: 'Urea', qty: 2, price: 300, unit: 'bag', dual: false }],
      }).success
    ).toBe(true);
  });

  it('validates payments, returns, and expenses', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    expect(
      paymentSchema.safeParse({ customer_id: uuid, amount: 250, mode: 'upi', payment_date: '2026-03-10' }).success
    ).toBe(true);
    expect(
      paymentSchema.safeParse({ customer_id: uuid, amount: 0, mode: 'upi', payment_date: '2026-03-10' }).success
    ).toBe(false);
    expect(
      returnSchema.safeParse({
        invoice_id: uuid,
        product_name: 'Urea',
        qty: 1,
        amount: 300,
        return_date: '2026-03-10',
      }).success
    ).toBe(true);
    expect(
      expenseSchema.safeParse({ category: 'Electricity', amount: 850, expense_date: '2026-03-10' }).success
    ).toBe(true);
  });
});
