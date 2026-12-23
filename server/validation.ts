import { z } from 'zod';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)');

export const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const optionalSeasonId = z.string().uuid().nullable().optional();

export const seasonSchema = z.object({
  name: z.string().trim().min(1, 'Season name is required').max(120),
  status: z.enum(['active', 'ended']).optional().default('active'),
  started_at: dateSchema,
  ended_at: dateSchema.nullable().optional(),
  notes: z.string().max(500).optional().default(''),
});

export const settingsSchema = z.object({
  shop_name: z.string().min(1).max(200),
  owner_name: z.string().max(200).default(''),
  address: z.string().max(500).default(''),
  license: z.string().max(100).default(''),
  upi: z.string().max(120).default(''),
  phone: z.string().max(30).default(''),
  email: z.string().max(200).default(''),
  logo: z.string().max(3_000_000).default(''),
});

export const customerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  phone: z.string().max(30).optional().default(''),
  address: z.string().max(500).optional().default(''),
  farmer_id: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{11}$/.test(v), 'Farmer ID / Agristack ID must be exactly 11 digits')
    .optional()
    .default(''),
  joined_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});

export const productSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(200),
  category: z.string().max(100).optional().default(''),
  dual: z.boolean().default(false),
  unit: z.string().max(30).nullable().optional(),
  price: z.coerce.number().min(0).nullable().optional(),
  base_unit: z.string().max(30).nullable().optional(),
  pack_unit: z.string().max(30).nullable().optional(),
  pack_size: z.coerce.number().positive().nullable().optional(),
  price_base: z.coerce.number().min(0).optional().default(0),
  price_pack: z.coerce.number().min(0).optional().default(0),
  cost: z.coerce.number().min(0).optional().default(0),
  cost_pack: z.coerce.number().min(0).optional(),
  stock: z.coerce.number().optional().default(0),
  low_stock_alert: z.coerce.number().min(0).optional().default(5),
  primary_unit: z.enum(['base_unit', 'pack_unit']).optional().default('base_unit'),
});

export const restockSchema = z.object({
  qty: z.coerce.number().positive('Quantity must be greater than 0'),
  add_type: z.enum(['base', 'pack']).default('base'),
});

export const invoiceLineSchema = z.object({
  product_id: z.string().uuid().nullable().optional(),
  product_name: z.string().min(1).max(200),
  dual: z.boolean().default(false),
  base_unit: z.string().max(30).nullable().optional(),
  pack_unit: z.string().max(30).nullable().optional(),
  pack_size: z.coerce.number().positive().nullable().optional(),
  price_base: z.coerce.number().min(0).optional().default(0),
  price_pack: z.coerce.number().min(0).optional().default(0),
  unit: z.string().max(30).nullable().optional(),
  qty: z.coerce.number().positive('Quantity must be greater than 0'),
  price: z.coerce.number().min(0),
});

export const createInvoiceSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  season_id: optionalSeasonId,
  invoice_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
  discount: z.coerce.number().min(0).default(0),
  paid: z.coerce.number().min(0).default(0),
  notes: z.string().max(1000).optional().default(''),
  lines: z.array(invoiceLineSchema).min(1, 'Add at least one item'),
});

export const oldDueSchema = z.object({
  customer_id: z.string().uuid(),
  season_id: optionalSeasonId,
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  invoice_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});

export const paymentSchema = z.object({
  customer_id: z.string().uuid(),
  season_id: optionalSeasonId,
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  mode: z.enum(['cash', 'upi', 'bank', 'cheque']).default('cash'),
  notes: z.string().max(500).optional().default(''),
  payment_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required').max(200),
  shop_name: z.string().max(200).optional().default(''),
  phone: z.string().max(30).optional().default(''),
  email: z.string().max(200).optional().default(''),
  address: z.string().max(500).optional().default(''),
  gst: z.string().max(60).optional().default(''),
  category: z.string().max(80).optional().default('Fertilizer'),
  notes: z.string().max(500).optional().default(''),
  opening_balance: z.coerce.number().optional().default(0),
  joined_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});

export const purchaseBillItemSchema = z.object({
  product_id: z.string().uuid().nullable().optional(),
  product_name: z.string().trim().min(1, 'Product name is required').max(200).optional(),
  dual: z.boolean().optional().default(false),
  unit: z.string().max(30).optional().default(''),
  qty: z.coerce.number().positive('Quantity must be greater than 0'),
  rate: z.coerce.number().min(0, 'Rate cannot be negative'),
  update_product_cost: z.boolean().optional().default(true),
  new_product: productSchema.optional(),
});

export const supplierInvoiceSchema = z.object({
  supplier_id: z.string().uuid(),
  season_id: optionalSeasonId,
  bill_no: z.string().max(100).optional().default(''),
  bill_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
  bill_mode: z.enum(['amount', 'itemized']).optional().default('amount'),
  subtotal: z.coerce.number().min(0).default(0),
  discount: z.coerce.number().min(0).default(0),
  paid: z.coerce.number().min(0).default(0),
  notes: z.string().max(500).optional().default(''),
  items: z.array(purchaseBillItemSchema).optional().default([]),
});

export const supplierPaymentSchema = z.object({
  supplier_id: z.string().uuid(),
  season_id: optionalSeasonId,
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  mode: z.enum(['cash', 'upi', 'bank', 'cheque']).default('cash'),
  notes: z.string().max(500).optional().default(''),
  payment_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});

export const returnSchema = z.object({
  invoice_id: z.string().uuid(),
  season_id: optionalSeasonId,
  product_id: z.string().uuid().nullable().optional(),
  product_name: z.string().min(1).max(200),
  unit: z.string().max(30).optional().default(''),
  qty: z.coerce.number().positive('Quantity must be greater than 0'),
  amount: z.coerce.number().positive('Refund amount must be greater than 0'),
  reason: z.string().max(500).optional().default(''),
  return_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});

export const expenseSchema = z.object({
  season_id: optionalSeasonId,
  category: z.string().trim().min(1, 'Category is required').max(120),
  amount: z.coerce.number().min(0, 'Amount cannot be negative'),
  notes: z.string().max(500).optional().default(''),
  expense_date: dateSchema,
  tx_time: z.string().max(10).optional().default(''),
});
