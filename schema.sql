-- ════════════════════════════════════════════════
-- SIMPEL TAPI NUMPEL POS — Supabase Schema
-- Jalankan di: Supabase Dashboard → SQL Editor → New Query
-- ════════════════════════════════════════════════

-- 1. PRODUCTS
create table if not exists products (
  id              text primary key,
  name            text not null,
  price           numeric(12,0) not null default 0,
  stock           integer not null default 0,
  stock_default   integer not null default 0,
  image_url       text default '',
  bundle          boolean not null default false,
  bundle_discount numeric(12,0) not null default 0,
  created_at      timestamptz default now()
);

-- 2. TRANSACTIONS
create table if not exists transactions (
  id            uuid primary key default gen_random_uuid(),
  subtotal      numeric(12,0) not null default 0,
  discount      numeric(12,0) not null default 0,
  grand_total   numeric(12,0) not null default 0,
  cash_received numeric(12,0) not null default 0,
  change_given  numeric(12,0) not null default 0,
  created_at    timestamptz default now()
);

-- 3. TRANSACTION ITEMS
create table if not exists transaction_items (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references transactions(id) on delete cascade,
  product_id     text,
  name           text not null,
  quantity       integer not null default 1,
  unit_price     numeric(12,0) not null default 0,
  subtotal       numeric(12,0) not null default 0,
  image_url      text default '',
  created_at     timestamptz default now()
);

-- 4. COUPONS
create table if not exists coupons (
  id         uuid primary key default gen_random_uuid(),
  coupon_no  text unique not null,
  status     text not null default 'Not Redeemed'
               check (status in ('Not Redeemed','Redeemed')),
  created_at timestamptz default now()
);

-- ── INDEX untuk performa ────────────────────────
create index if not exists idx_txn_items_txn_id on transaction_items(transaction_id);
create index if not exists idx_txn_items_product_id on transaction_items(product_id);

-- ── Row Level Security — aktifkan akses anon ───
alter table products          enable row level security;
alter table transactions      enable row level security;
alter table transaction_items enable row level security;
alter table coupons           enable row level security;

-- Policy: izinkan semua operasi dari anon key
create policy "anon_all" on products          for all using (true) with check (true);
create policy "anon_all" on transactions      for all using (true) with check (true);
create policy "anon_all" on transaction_items for all using (true) with check (true);
create policy "anon_all" on coupons           for all using (true) with check (true);
