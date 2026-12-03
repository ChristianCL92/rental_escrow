
create extension if not exists btree_gist;

create table bookings (
  id uuid default gen_random_uuid() primary key,
  apartment_id bigint not null,
  check_in_date date not null,
  check_out_date date not null,
  guest_wallet text not null,
  -- pending (unpaid hold), confirmed (paid into escrow), released (the owner
  -- was paid out of the escrow) or cancelled (refunded, or a hold given up).
  status text not null default 'pending',
  -- The transaction that paid into escrow.
  tx_signature text,
  -- What that payment put in escrow, in USDC base units (1 USDC =
  -- 1,000,000), stored when the booking is confirmed. Null for holds and for
  -- bookings confirmed before the column was added.
  amount bigint check (amount > 0),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),

  constraint valid_date_range check (check_out_date > check_in_date),

  -- Cancelled bookings free their nights; every other status holds them.
  -- This is the live definition.
  constraint no_overlapping_bookings exclude using gist (
    apartment_id with =,
    daterange(check_in_date, check_out_date) with &&
  ) where (status <> 'cancelled')
);

-- Indexes
create index idx_bookings_apartment_status on bookings(apartment_id, status);
create index idx_bookings_guest on bookings(guest_wallet);

-- Row Level Security is enabled with no policies (enabled in the dashboard).
-- The app reaches this table only from its server routes, with the service
-- role key, which bypasses RLS; with no policies the anon and authenticated
-- keys can read or change nothing.
alter table bookings enable row level security;
