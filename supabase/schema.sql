-- ============================================================
-- KRISHI BANDHU — COMPLETE SUPABASE POSTGRESQL SCHEMA
-- Run this entire file in Supabase Dashboard -> SQL Editor
-- ============================================================

create extension if not exists pgcrypto;

-- 1. SHOP SETTINGS (Singleton row id = 1)
create table if not exists public.settings (
  id integer primary key default 1 check (id = 1),
  shop_name text not null default 'Krishi Bandhu',
  owner_name text not null default 'Gourgopal Das',
  address text not null default 'Kutki, Belda, West Medinipur, 721451',
  license text not null default 'P04583',
  upi text not null default '8158015368@ptyes',
  phone text default '',
  email text default '',
  logo text default '',
  updated_at timestamptz not null default now()
);

insert into public.settings (id, shop_name, owner_name, address, license, upi)
values (1, 'Krishi Bandhu', 'Gourgopal Das', 'Kutki, Belda, West Medinipur, 721451', 'P04583', '8158015368@ptyes')
on conflict (id) do nothing;

-- 2. CUSTOMERS
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text default '',
  address text default '',
  farmer_id text default '',
  joined_date date not null default current_date,
  tx_time text default '',
  share_token text unique not null default encode(gen_random_bytes(10), 'hex'),
  total_bought numeric(14,2) not null default 0,
  total_paid numeric(14,2) not null default 0,
  due numeric(14,2) not null default 0,
  rating numeric(3,1) not null default 5.0,
  created_at timestamptz not null default now()
);

create index if not exists idx_customers_name on public.customers (name);
create index if not exists idx_customers_share_token on public.customers (share_token);

-- 3. PRODUCTS (Single-unit & Dual-unit support with 4-decimal cost precision)
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text default '',
  dual boolean not null default false,
  unit text,
  price numeric(14,4) default 0,
  base_unit text,
  pack_unit text,
  pack_size numeric(14,4),
  price_base numeric(14,4) not null default 0,
  price_pack numeric(14,2) not null default 0,
  cost numeric(14,4) not null default 0,
  stock numeric(14,4) not null default 0,
  low_stock_alert numeric(14,4) not null default 5,
  primary_unit text not null default 'base_unit' check (primary_unit in ('base_unit', 'pack_unit')),
  created_at timestamptz not null default now()
);

create index if not exists idx_products_name on public.products (name);
create index if not exists idx_products_category on public.products (category);

-- 4. INVOICES (Includes regular KB-, OLD- opening balance, and negative RET- credit notes)
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text unique not null,
  customer_id uuid references public.customers(id) on delete set null,
  subtotal numeric(14,2) not null default 0,
  discount numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  paid numeric(14,2) not null default 0,
  due numeric(14,2) not null default 0,
  notes text default '',
  invoice_date date not null default current_date,
  tx_time text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_invoices_customer_id on public.invoices (customer_id);
create index if not exists idx_invoices_date on public.invoices (invoice_date desc);

-- 5. INVOICE ITEMS (ON DELETE CASCADE prevents orphaned items)
create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  dual boolean not null default false,
  base_unit text,
  pack_unit text,
  pack_size numeric(14,4),
  price_base numeric(14,4) not null default 0,
  price_pack numeric(14,4) not null default 0,
  unit text,
  qty numeric(14,4) not null default 0,
  price numeric(14,4) not null default 0,
  total numeric(14,2) not null default 0,
  cost_basis numeric(14,4),
  cogs_total numeric(14,2),
  batch_allocations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_invoice_items_invoice_id on public.invoice_items (invoice_id);
create index if not exists idx_invoice_items_product_id on public.invoice_items (product_id);

-- 6. CUSTOMER PAYMENTS
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  mode text not null default 'cash' check (mode in ('cash', 'upi', 'bank', 'cheque')),
  notes text default '',
  payment_date date not null default current_date,
  tx_time text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_payments_customer_id on public.payments (customer_id);
create index if not exists idx_payments_date on public.payments (payment_date desc);

-- 7. SUPPLIERS
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  shop_name text default '',
  phone text default '',
  email text default '',
  address text default '',
  gst text default '',
  category text default 'Fertilizer',
  notes text default '',
  opening_balance numeric(14,2) not null default 0,
  joined_date date not null default current_date,
  tx_time text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_suppliers_name on public.suppliers (name);

-- 8. SUPPLIER PURCHASE BILLS
create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  bill_no text default '',
  bill_date date not null default current_date,
  tx_time text default '',
  bill_mode text not null default 'amount' check (bill_mode in ('amount', 'itemized')),
  subtotal numeric(14,2) not null default 0,
  discount numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  paid numeric(14,2) not null default 0,
  notes text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_supplier_invoices_supplier_id on public.supplier_invoices (supplier_id);
create index if not exists idx_supplier_invoices_date on public.supplier_invoices (bill_date desc);

-- 8b. SUPPLIER PURCHASE BILL ITEMS (Itemized purchase bills auto-restock inventory)
create table if not exists public.supplier_invoice_items (
  id uuid primary key default gen_random_uuid(),
  supplier_invoice_id uuid not null references public.supplier_invoices(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  dual boolean not null default false,
  unit text default '',
  base_unit text,
  pack_unit text,
  pack_size numeric(14,4),
  qty numeric(14,4) not null default 0,
  base_qty numeric(14,4) not null default 0,
  rate numeric(14,4) not null default 0,
  cost_per_base numeric(14,4) not null default 0,
  total numeric(14,2) not null default 0,
  update_product_cost boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_sup_inv_items_bill_id on public.supplier_invoice_items (supplier_invoice_id);
create index if not exists idx_sup_inv_items_product_id on public.supplier_invoice_items (product_id);

-- 8c. PRODUCT COST BATCHES (FIFO — sell oldest stock cost first)
create table if not exists public.product_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  supplier_invoice_id uuid references public.supplier_invoices(id) on delete cascade,
  supplier_invoice_item_id uuid references public.supplier_invoice_items(id) on delete cascade,
  source text not null default 'purchase' check (source in ('opening', 'purchase', 'restock', 'return', 'manual')),
  received_date date not null default current_date,
  unit_cost numeric(14,4) not null default 0,
  qty_received numeric(14,4) not null default 0,
  qty_remaining numeric(14,4) not null default 0,
  notes text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_product_batches_fifo on public.product_batches (product_id, received_date asc, created_at asc);
create index if not exists idx_product_batches_bill on public.product_batches (supplier_invoice_id);

-- 9. SUPPLIER PAYMENTS
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  mode text not null default 'cash' check (mode in ('cash', 'upi', 'bank', 'cheque')),
  notes text default '',
  payment_date date not null default current_date,
  tx_time text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_supplier_payments_supplier_id on public.supplier_payments (supplier_id);
create index if not exists idx_supplier_payments_date on public.supplier_payments (payment_date desc);

-- 10. RETURNS / REFUNDS
create table if not exists public.returns (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.invoices(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  unit text default '',
  qty numeric(14,4) not null default 0,
  base_qty numeric(14,4) not null default 0,
  amount numeric(14,2) not null default 0,
  reason text default '',
  return_date date not null default current_date,
  tx_time text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_returns_invoice_id on public.returns (invoice_id);
create index if not exists idx_returns_date on public.returns (return_date desc);

-- 11. EXPENSES
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  amount numeric(14,2) not null check (amount >= 0),
  notes text default '',
  expense_date date not null default current_date,
  tx_time text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_expenses_date on public.expenses (expense_date desc);

-- ============================================================
-- AUTOMATIC CUSTOMER BALANCE & RATING RECALCULATION TRIGGER
-- ============================================================
create or replace function public.recalculate_customer_totals(p_customer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bought numeric(14,2) := 0;
  v_inv_paid numeric(14,2) := 0;
  v_extra_paid numeric(14,2) := 0;
  v_paid numeric(14,2) := 0;
  v_due numeric(14,2) := 0;
  v_ratio numeric := 1;
  v_score numeric := 5.0;
begin
  if p_customer_id is null then
    return;
  end if;

  select coalesce(sum(total), 0), coalesce(sum(paid), 0)
    into v_bought, v_inv_paid
  from public.invoices
  where customer_id = p_customer_id;

  select coalesce(sum(amount), 0)
    into v_extra_paid
  from public.payments
  where customer_id = p_customer_id;

  v_paid := v_inv_paid + v_extra_paid;
  v_due := v_bought - v_paid;

  if v_bought > 0 then
    v_ratio := v_paid / v_bought;
    v_score := v_ratio * 5.0;
    if v_due > 0 then
      if (v_due / v_bought) > 0.5 then
        v_score := v_score - 1.5;
      elsif (v_due / v_bought) > 0.25 then
        v_score := v_score - 0.8;
      end if;
    end if;
    v_score := greatest(1.0, least(5.0, round(v_score::numeric, 1)));
  else
    v_score := 5.0;
  end if;

  update public.customers
     set total_bought = v_bought,
         total_paid = v_paid,
         due = greatest(0, v_due),
         rating = v_score
   where id = p_customer_id;
end;
$$;

create or replace function public.trg_sync_customer_totals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.recalculate_customer_totals(old.customer_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.customer_id is distinct from new.customer_id then
    perform public.recalculate_customer_totals(old.customer_id);
  end if;
  perform public.recalculate_customer_totals(new.customer_id);
  return new;
end;
$$;

drop trigger if exists trg_invoices_customer_totals on public.invoices;
create trigger trg_invoices_customer_totals
after insert or update or delete on public.invoices
for each row execute function public.trg_sync_customer_totals();

drop trigger if exists trg_payments_customer_totals on public.payments;
create trigger trg_payments_customer_totals
after insert or update or delete on public.payments
for each row execute function public.trg_sync_customer_totals();

-- ============================================================
-- PUBLIC CUSTOMER PORTAL RPC (Called by #/c/:token)
-- ============================================================
create or replace function public.get_shared_customer_data(t text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer jsonb;
  v_customer_id uuid;
  v_invoices jsonb;
  v_payments jsonb;
  v_settings jsonb;
begin
  select id, to_jsonb(c)
    into v_customer_id, v_customer
  from public.customers c
  where c.share_token = t
  limit 1;

  if v_customer_id is null then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(i) order by i.invoice_date desc), '[]'::jsonb)
    into v_invoices
  from public.invoices i
  where i.customer_id = v_customer_id;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.payment_date desc), '[]'::jsonb)
    into v_payments
  from public.payments p
  where p.customer_id = v_customer_id;

  select to_jsonb(s)
    into v_settings
  from (
    select shop_name, owner_name, address, license, upi, phone, logo
    from public.settings
    where id = 1
  ) s;

  return jsonb_build_object(
    'customer', v_customer,
    'invoices', v_invoices,
    'payments', v_payments,
    'settings', v_settings
  );
end;
$$;

grant execute on function public.get_shared_customer_data(text) to anon, authenticated;

-- ============================================================
-- SCHEMA, TABLE & SEQUENCE GRANTS + ROW LEVEL SECURITY (RLS)
-- Authenticated shop owner (manually added in Supabase Auth) gets full access.
-- Direct anon table access is revoked (public portal uses the SECURITY DEFINER RPC).
-- Safe & idempotent: re-running fixes "permission denied for table ..." errors
-- without modifying or deleting any existing data.
-- ============================================================
grant usage on schema public to anon, authenticated;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'settings', 'customers', 'products', 'invoices', 'invoice_items',
    'payments', 'suppliers', 'supplier_invoices', 'supplier_invoice_items',
    'product_batches', 'supplier_payments', 'returns', 'expenses'
  ] loop
    execute format('revoke all on table public.%I from anon;', tbl);
    execute format('grant select, insert, update, delete on table public.%I to authenticated;', tbl);
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists "authenticated_all_%s" on public.%I;', tbl, tbl);
    execute format(
      'create policy "authenticated_all_%s" on public.%I for all to authenticated using (true) with check (true);',
      tbl, tbl
    );
  end loop;
end;
$$;

-- Safe idempotent upgrades for existing databases
alter table public.products alter column price_base type numeric(14,4);
alter table public.products alter column price type numeric(14,4);
alter table public.invoice_items alter column price type numeric(14,4);
alter table public.invoice_items alter column price_base type numeric(14,4);
alter table public.invoice_items alter column price_pack type numeric(14,4);
alter table public.supplier_invoices add column if not exists bill_mode text not null default 'amount';
alter table public.invoice_items add column if not exists cost_basis numeric(14,4);
alter table public.invoice_items add column if not exists cogs_total numeric(14,2);
alter table public.invoice_items add column if not exists batch_allocations jsonb not null default '[]'::jsonb;
alter table public.customers add column if not exists farmer_id text default '';

-- Seasons table for season-wise accounting (with universal All Time toggle)
create table if not exists public.seasons (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'active' check (status in ('active', 'ended')),
  started_at date not null default current_date,
  ended_at date,
  notes text default '',
  created_at timestamptz not null default now()
);
create index if not exists idx_seasons_started_at on public.seasons (started_at desc);
alter table public.invoices add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.payments add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.supplier_invoices add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.supplier_payments add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.returns add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.expenses add column if not exists season_id uuid references public.seasons(id) on delete set null;
revoke all on table public.seasons from anon;
grant select, insert, update, delete on table public.seasons to authenticated;
alter table public.seasons enable row level security;
drop policy if exists "authenticated_all_seasons" on public.seasons;
create policy "authenticated_all_seasons" on public.seasons for all to authenticated using (true) with check (true);

grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;

