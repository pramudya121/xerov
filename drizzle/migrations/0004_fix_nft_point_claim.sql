create or replace function public.claim_nft_point(p_wallet_address text)
returns table (total_points numeric, last_claim_at timestamptz, claim_id uuid, points_awarded numeric)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_balance public.nft_point_balances%rowtype;
  v_now timestamptz;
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

  v_now := clock_timestamp();
  if v_balance.last_claim_at is not null and v_balance.last_claim_at > v_now - interval '24 hours' then
    raise exception using errcode = 'P0001', message = 'COOLDOWN_ACTIVE';
  end if;

  update public.nft_point_balances as balances
  set total_points = balances.total_points + 1.5625,
      last_claim_at = v_now,
      updated_at = v_now
  where balances.wallet_address = p_wallet_address
  returning balances.* into v_balance;

  insert into public.nft_point_claims (wallet_address, points, claimed_at)
  values (p_wallet_address, 1.5625, v_now)
  returning id into v_claim_id;

  return query select v_balance.total_points, v_balance.last_claim_at, v_claim_id, 1.5625::numeric;
end;
$$;

revoke all on function public.claim_nft_point(text) from public, anon, authenticated;
grant execute on function public.claim_nft_point(text) to service_role;
