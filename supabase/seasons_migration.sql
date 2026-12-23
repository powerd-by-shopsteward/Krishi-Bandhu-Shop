-- ============================================================
-- KRISHI BANDHU — SEASONS MIGRATION (SAFE & IDEMPOTENT)
-- Run this once in Supabase Dashboard -> SQL Editor.
-- Creates the "2026 amon" active season and assigns all
-- existing invoices, payments, purchases, returns & expenses
-- to it. NO data is ever deleted.
-- ============================================================

create extension if not exists pgcrypto;

-- 1. SEASONS TABLE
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
create index if not exists idx_seasons_status on public.seasons (status);

-- 2. OPTIONAL season_id ON ALL 6 TRANSACTION TABLES
alter table public.invoices add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.payments add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.supplier_invoices add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.supplier_payments add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.returns add column if not exists season_id uuid references public.seasons(id) on delete set null;
alter table public.expenses add column if not exists season_id uuid references public.seasons(id) on delete set null;

create index if not exists idx_invoices_season_id on public.invoices (season_id);
create index if not exists idx_payments_season_id on public.payments (season_id);
create index if not exists idx_supplier_invoices_season_id on public.supplier_invoices (season_id);
create index if not exists idx_supplier_payments_season_id on public.supplier_payments (season_id);
create index if not exists idx_returns_season_id on public.returns (season_id);
create index if not exists idx_expenses_season_id on public.expenses (season_id);

-- 3. RLS & GRANTS FOR AUTHENTICATED SHOP OWNER
revoke all on table public.seasons from anon;
grant select, insert, update, delete on table public.seasons to authenticated;
alter table public.seasons enable row level security;
drop policy if exists "authenticated_all_seasons" on public.seasons;
create policy "authenticated_all_seasons" on public.seasons for all to authenticated using (true) with check (true);

-- 4. CREATE DEFAULT ACTIVE SEASON "2026 amon" & TAG ALL EXISTING RECORDS
do $$
declare
  v_season_id uuid;
  v_min_date date;
begin
  select id into v_season_id
  from public.seasons
  where lower(name) = '2026 amon'
  limit 1;

  if v_season_id is null then
    select least(
      coalesce((select min(invoice_date) from public.invoices), current_date),
      coalesce((select min(bill_date) from public.supplier_invoices), current_date),
      coalesce((select min(payment_date) from public.payments), current_date),
      coalesce((select min(expense_date) from public.expenses), current_date),
      current_date
    ) into v_min_date;

    insert into public.seasons (name, status, started_at, ended_at, notes)
    values (
      '2026 amon',
      'active',
      coalesce(v_min_date, current_date),
      null,
      'Default season containing all existing records'
    )
    returning id into v_season_id;
  end if;

  -- Tag every existing untagged record into "2026 amon"
  update public.invoices set season_id = v_season_id where season_id is null;
  update public.payments set season_id = v_season_id where season_id is null;
  update public.supplier_invoices set season_id = v_season_id where season_id is null;
  update public.supplier_payments set season_id = v_season_id where season_id is null;
  update public.returns set season_id = v_season_id where season_id is null;
  update public.expenses set season_id = v_season_id where season_id is null;
end;
$$;
