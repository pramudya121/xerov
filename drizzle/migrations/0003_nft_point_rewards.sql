create table public.nft_point_balances (
  wallet_address text primary key check (wallet_address ~ '^0x[a-f0-9]{40}$'),
  total_points numeric(20, 4) not null default 0 check (total_points >= 0),
  last_claim_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.nft_point_balances is 'Public aggregate ORVEX Point balance by wallet. Writes are server-only.';

alter table public.nft_point_balances enable row level security;
revoke all on public.nft_point_balances from public, anon, authenticated;
grant select on public.nft_point_balances to anon, authenticated;
grant all on public.nft_point_balances to service_role;
create policy "Public can read point balances"
  on public.nft_point_balances for select to anon, authenticated using (true);
create policy "Service role manages point balances"
  on public.nft_point_balances for all to service_role using (true) with check (true);

create table public.nft_point_claims (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null check (wallet_address ~ '^0x[a-f0-9]{40}$'),
  points numeric(20, 4) not null check (points > 0),
  claimed_at timestamptz not null default now()
);

create index nft_point_claims_wallet_claimed_at_idx
  on public.nft_point_claims (wallet_address, claimed_at desc);

comment on table public.nft_point_claims is 'Private server-only ORVEX Point claim ledger.';

create table public.nft_point_nonces (
  nonce text primary key,
  wallet_address text not null check (wallet_address ~ '^0x[a-f0-9]{40}$'),
  expires_at timestamptz not null
);

comment on table public.nft_point_nonces is 'Single-use wallet signatures for ORVEX Point claims.';

alter table public.nft_point_claims enable row level security;
revoke all on public.nft_point_claims from public, anon, authenticated;
grant all on public.nft_point_claims to service_role;
create policy "Service role manages point claims"
  on public.nft_point_claims for all to service_role using (true) with check (true);

alter table public.nft_point_nonces enable row level security;
revoke all on public.nft_point_nonces from public, anon, authenticated;
grant all on public.nft_point_nonces to service_role;
create policy "Service role manages point nonces"
  on public.nft_point_nonces for all to service_role using (true) with check (true);

create or replace function public.claim_nft_point(p_wallet_address text)
returns table (total_points numeric, last_claim_at timestamptz, claim_id uuid, points_awarded numeric)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_balance public.nft_point_balances%rowtype;
  v_now timestamptz := clock_timestamp();
  v_claim_id uuid;
begin
  if p_wallet_address !~ '^0x[a-f0-9]{40}$' then
    raise exception using errcode = '22023', message = 'INVALID_WALLET';
  end if;

  insert into public.nft_point_balances (wallet_address)
  values (p_wallet_address)
  on conflict (wallet_address) do nothing;

  select * into v_balance
  from public.nft_point_balances
  where wallet_address = p_wallet_address
  for update;

  if v_balance.last_claim_at is not null and v_balance.last_claim_at > v_now - interval '24 hours' then
    raise exception using errcode = 'P0001', message = 'COOLDOWN_ACTIVE';
  end if;

  update public.nft_point_balances
  set total_points = total_points + 1.5625,
      last_claim_at = v_now,
      updated_at = v_now
  where wallet_address = p_wallet_address
  returning * into v_balance;

  insert into public.nft_point_claims (wallet_address, points, claimed_at)
  values (p_wallet_address, 1.5625, v_now)
  returning id into v_claim_id;

  return query select v_balance.total_points, v_balance.last_claim_at, v_claim_id, 1.5625::numeric;
end;
$$;

revoke all on function public.claim_nft_point(text) from public, anon, authenticated;
grant execute on function public.claim_nft_point(text) to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'nft_point_balances'
  ) then
    execute 'alter publication supabase_realtime add table public.nft_point_balances';
  end if;
end;
$$;
