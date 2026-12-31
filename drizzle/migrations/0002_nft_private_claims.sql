create table public.nft_claims (
  tx_hash text not null check (tx_hash ~ '^0x[a-f0-9]{64}$'),
  log_index integer not null,
  wallet_address text not null check (wallet_address ~ '^0x[a-f0-9]{40}$'),
  token_id numeric(78, 0) not null,
  quantity integer not null check (quantity > 0),
  block_number numeric(78, 0) not null,
  claimed_at timestamptz not null,
  primary key (tx_hash, log_index)
);

create index nft_claims_wallet_claimed_at_idx on public.nft_claims (wallet_address, claimed_at);

comment on table public.nft_claims is 'Verified ORVEX Passport claim events. Private server-only registry; public access is intentionally disabled.';

grant all on public.nft_claims to service_role;
alter table public.nft_claims enable row level security;
create policy "service role full access" on public.nft_claims
  for all to service_role using (true) with check (true);

create table public.nft_admin_nonces (
  nonce text primary key,
  expires_at timestamptz not null
);

comment on table public.nft_admin_nonces is 'Consumed one-time wallet proof nonces for private NFT registry access.';

grant all on public.nft_admin_nonces to service_role;
alter table public.nft_admin_nonces enable row level security;
create policy "service role full access" on public.nft_admin_nonces
  for all to service_role using (true) with check (true);
