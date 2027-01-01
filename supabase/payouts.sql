-- SwiftFind payout engine.
--
-- Escrow releases money to a vendor in two steps, and neither needs an admin:
--
--   1. The buyer confirms delivery (or the 72-hour inspection window closes with
--      no dispute) and the order becomes COMPLETED_RELEASED.
--   2. `payout_queue_order()` writes one row into `payout_transfers` for the full
--      product price. The 5% escrow fee stays in the SwiftFind Paystack balance
--      because it is never part of the transfer.
--
-- The Paystack transfer itself is made by `supabase/functions/paystack-payout`
-- with the service role, so this file holds no secret. Every function here is
-- SECURITY DEFINER and revoked from anon/authenticated: the browser reaches the
-- seller-facing parts through `escrow_gateway`, and the money parts only through
-- the Edge Function.
--
-- Apply with:
--   psql "$DATABASE_URL" -f supabase/payouts.sql
-- then re-apply supabase/escrow.sql (the gateway reads these tables).

create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------- bank account
-- Paystack identifies a destination by its own code, so the account keeps the
-- bank code, the resolved account name and the transfer recipient next to the
-- numbers the vendor typed.
alter table public.vendor_payout_accounts
  add column if not exists bank_code text,
  add column if not exists recipient_code text,
  add column if not exists recipient_status text not null default 'pending',
  add column if not exists resolved_name text,
  add column if not exists verified_at timestamptz;

-- ------------------------------------------------------------- transfer ledger
-- One row per transfer. `queued` means the order is released and the money is
-- owed; `processing` means Paystack accepted the transfer; `success` means the
-- vendor's bank confirmed it. A dispute can never appear here: an order is only
-- queued once it is released.
create table if not exists public.payout_transfers (
  id text primary key,
  uid text not null,
  order_id text,
  amount numeric(14,2) not null,
  amount_kobo bigint not null,
  recipient_code text not null,
  reference text not null unique,
  status text not null default 'queued',
  transfer_code text,
  reason text,
  attempts integer not null default 0,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payout_transfers_uid_idx
  on public.payout_transfers (uid, created_at desc);

-- An order can only be paid once. A failed transfer frees the slot so a retry
-- can queue again.
create unique index if not exists payout_transfers_order_live_idx
  on public.payout_transfers (order_id)
  where order_id is not null and status in ('queued', 'processing', 'success');

alter table public.payout_transfers enable row level security;
-- No policies on purpose: the service role writes, the gateway reads summaries.

-- --------------------------------------------------------------- recipient ops
create or replace function public.payout_save_recipient(
  p_uid text,
  p_bank_code text,
  p_bank_name text,
  p_account_number text,
  p_account_name text,
  p_recipient_code text
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if coalesce(btrim(p_uid), '') = '' then
    raise exception 'Missing seller.';
  end if;
  if coalesce(btrim(p_recipient_code), '') = '' then
    raise exception 'Missing Paystack recipient code.';
  end if;
  if coalesce(p_account_number, '') !~ '^[0-9]{10}$' then
    raise exception 'Enter a 10-digit Nigerian account number.';
  end if;
  insert into public.vendor_payout_accounts
    (uid, bank_name, account_number, account_name, bank_code, recipient_code,
     recipient_status, resolved_name, verified_at, updated_at)
  values
    (p_uid, left(btrim(coalesce(p_bank_name, '')), 80), p_account_number,
     left(btrim(coalesce(p_account_name, '')), 80), left(btrim(coalesce(p_bank_code, '')), 10),
     p_recipient_code, 'verified', left(btrim(coalesce(p_account_name, '')), 80), now(), now())
  on conflict (uid) do update
    set bank_name = excluded.bank_name,
        account_number = excluded.account_number,
        account_name = excluded.account_name,
        bank_code = excluded.bank_code,
        recipient_code = excluded.recipient_code,
        recipient_status = 'verified',
        resolved_name = excluded.resolved_name,
        verified_at = now(),
        updated_at = now();
  return jsonb_build_object(
    'ok', true,
    'recipientCode', p_recipient_code,
    'accountName', left(btrim(coalesce(p_account_name, '')), 80)
  );
end;
$$;

create or replace function public.payout_account_for(p_uid text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.vendor_payout_accounts;
begin
  select * into v_row from public.vendor_payout_accounts where uid = p_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'payout_account_missing');
  end if;
  if coalesce(v_row.recipient_code, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'recipient_missing',
      'account', jsonb_build_object('bankName', v_row.bank_name, 'accountNumber', v_row.account_number, 'accountName', v_row.account_name));
  end if;
  return jsonb_build_object(
    'ok', true,
    'recipientCode', v_row.recipient_code,
    'account', jsonb_build_object(
      'bankName', v_row.bank_name,
      'bankCode', v_row.bank_code,
      'accountNumber', v_row.account_number,
      'accountName', v_row.account_name,
      'verifiedAt', v_row.verified_at
    )
  );
end;
$$;

-- --------------------------------------------------------------- queue a payout
-- Queues the full product price for one released order. The escrow fee is not
-- part of `price_amount`, so the platform keeps its 5% by simply not sending it.
create or replace function public.payout_queue_order(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_order record;
  v_account jsonb;
  v_existing public.payout_transfers;
  v_amount numeric(14,2);
  v_id text;
begin
  perform pg_advisory_xact_lock(hashtext('swiftfind-payout:' || coalesce(p_order_id, '')));

  select o.id, o.data, o.status, o.seller_uid, o.price_amount
    into v_order
    from public.orders o where o.id = p_order_id limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'order_missing');
  end if;
  if v_order.status <> 'COMPLETED_RELEASED' then
    return jsonb_build_object('ok', false, 'reason', 'order_not_released', 'status', v_order.status);
  end if;
  if jsonb_typeof(v_order.data -> 'dispute') = 'object' then
    return jsonb_build_object('ok', false, 'reason', 'dispute_open');
  end if;

  select * into v_existing from public.payout_transfers
   where order_id = p_order_id and status in ('queued', 'processing', 'success') limit 1;
  if found then
    return jsonb_build_object('ok', true, 'duplicate', true,
      'id', v_existing.id, 'reference', v_existing.reference, 'status', v_existing.status);
  end if;

  v_account := public.payout_account_for(v_order.seller_uid);
  if not coalesce((v_account ->> 'ok')::boolean, false) then
    return v_account || jsonb_build_object('reason', coalesce(v_account ->> 'reason', 'recipient_missing'));
  end if;

  v_amount := round(greatest(0, coalesce(v_order.price_amount, 0))::numeric, 2);
  if v_amount <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'amount_invalid');
  end if;

  v_id := 'pt_' || replace(gen_random_uuid()::text, '-', '');
  insert into public.payout_transfers
    (id, uid, order_id, amount, amount_kobo, recipient_code, reference, status, data)
  values
    (v_id, v_order.seller_uid, p_order_id, v_amount, round(v_amount * 100)::bigint,
     v_account ->> 'recipientCode', 'swiftfind-' || p_order_id, 'queued',
     jsonb_build_object(
       'productTitle', coalesce(v_order.data ->> 'productTitle', ''),
       'buyerUid', coalesce(v_order.data ->> 'buyerUid', ''),
       'feeAmount', coalesce((v_order.data ->> 'fee')::numeric, 0)
     ));
  return jsonb_build_object('ok', true, 'duplicate', false, 'id', v_id,
    'reference', 'swiftfind-' || p_order_id, 'amount', v_amount,
    'amountKobo', round(v_amount * 100)::bigint,
    'recipientCode', v_account ->> 'recipientCode');
end;
$$;

-- The manual "pay out my balance" path: released money that has no queued or
-- paid transfer yet. It keeps the ledger single: a balance payout is a row in
-- the same table with no order attached.
create or replace function public.payout_queue_balance(p_uid text, p_amount numeric default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_available numeric(14,2);
  v_account jsonb;
  v_amount numeric(14,2);
  v_id text;
begin
  perform pg_advisory_xact_lock(hashtext('swiftfind-payout-balance:' || coalesce(p_uid, '')));

  select coalesce(sum(o.price_amount), 0) into v_available
    from public.orders o
   where o.seller_uid = p_uid and o.status = 'COMPLETED_RELEASED';
  v_available := v_available - coalesce((
    select sum(t.amount) from public.payout_transfers t
     where t.uid = p_uid and t.status in ('queued', 'processing', 'success')
  ), 0);
  v_available := round(greatest(0, v_available), 2);

  if v_available <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_available_balance');
  end if;
  v_amount := round(coalesce(p_amount, v_available)::numeric, 2);
  if v_amount <= 0 or v_amount > v_available then
    return jsonb_build_object('ok', false, 'reason', 'amount_exceeds_available', 'available', v_available);
  end if;

  v_account := public.payout_account_for(p_uid);
  if not coalesce((v_account ->> 'ok')::boolean, false) then
    return v_account;
  end if;

  v_id := 'pt_' || replace(gen_random_uuid()::text, '-', '');
  insert into public.payout_transfers
    (id, uid, order_id, amount, amount_kobo, recipient_code, reference, status, data)
  values
    (v_id, p_uid, null, v_amount, round(v_amount * 100)::bigint,
     v_account ->> 'recipientCode',
     'swiftfind-balance-' || replace(gen_random_uuid()::text, '-', ''), 'queued',
     jsonb_build_object('kind', 'balance'));
  return jsonb_build_object('ok', true, 'id', v_id, 'amount', v_amount,
    'amountKobo', round(v_amount * 100)::bigint,
    'recipientCode', v_account ->> 'recipientCode');
end;
$$;

-- --------------------------------------------------------------- claim a payout
-- `FOR UPDATE SKIP LOCKED` means two concurrent sweeps (the buyer's confirm tap
-- and the cron) can never send the same transfer twice.
create or replace function public.payout_claim_next(p_uid text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.payout_transfers;
begin
  select * into v_row
    from public.payout_transfers
   where status = 'queued'
     and (p_uid is null or uid = p_uid)
   order by created_at
   for update skip locked
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'queue_empty');
  end if;
  update public.payout_transfers
     set status = 'processing',
         attempts = attempts + 1,
         updated_at = now()
   where id = v_row.id;
  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'uid', v_row.uid,
    'orderId', v_row.order_id,
    'amount', v_row.amount,
    'amountKobo', v_row.amount_kobo,
    'recipientCode', v_row.recipient_code,
    'reference', v_row.reference,
    'attempts', v_row.attempts + 1
  );
end;
$$;

-- ------------------------------------------------------------ transfer outcome
-- Paystack's transfer webhook and the API response both land here. The function
-- only moves a row forward, so a retried webhook is a no-op.
create or replace function public.payout_mark_transfer(
  p_reference text,
  p_status text,
  p_transfer_code text default null,
  p_reason text default null,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.payout_transfers;
  v_status text := lower(coalesce(p_status, ''));
  v_order record;
begin
  if v_status not in ('processing', 'success', 'failed', 'reversed', 'queued') then
    raise exception 'Unknown transfer status %', p_status;
  end if;
  select * into v_row from public.payout_transfers
   where reference = p_reference or data ->> 'transferReference' = p_reference
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'transfer_missing');
  end if;
  if v_row.status = 'success' then
    return jsonb_build_object('ok', true, 'duplicate', true, 'status', 'success');
  end if;
  update public.payout_transfers
     set status = v_status,
         transfer_code = coalesce(nullif(btrim(coalesce(p_transfer_code, '')), ''), transfer_code),
         reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), reason),
         data = data || coalesce(p_payload, '{}'::jsonb),
         updated_at = now()
   where id = v_row.id;

  if v_row.order_id is not null then
    select o.id, o.data into v_order from public.orders o where o.id = v_row.order_id limit 1;
    if found then
      update public.orders
         set data = (v_order.data - 'id') || jsonb_build_object(
               'payoutStatus', case when v_status = 'success' then 'paid' else v_status end,
               'payoutReference', p_reference,
               'payoutAmount', v_row.amount,
               'payoutUpdatedAt', now(),
               'updatedAt', now()
             ),
             updated_at = now()
       where id = v_order.id;
    end if;
  end if;

  if v_status = 'success' then
    perform public.escrow_notify(
      v_row.uid, 'payout', 'Payout sent',
      'NGN ' || to_char(v_row.amount, 'FM999,999,999') || ' left the escrow account and is on its way to your bank.',
      '/dashboard/wallet'
    );
  elsif v_status = 'failed' then
    perform public.escrow_notify(
      v_row.uid, 'payout', 'Payout needs attention',
      coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Paystack could not complete the transfer.') || ' Your money is still held in escrow.',
      '/dashboard/wallet'
    );
  end if;

  return jsonb_build_object('ok', true, 'duplicate', false, 'status', v_status);
end;
$$;

-- ------------------------------------------------------------------ summary
create or replace function public.payout_summary(p_uid text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_released numeric(14,2);
  v_paid numeric(14,2);
  v_in_flight numeric(14,2);
  v_recent jsonb;
begin
  select coalesce(sum(o.price_amount), 0) into v_released
    from public.orders o where o.seller_uid = p_uid and o.status = 'COMPLETED_RELEASED';
  select coalesce(sum(t.amount), 0) into v_paid
    from public.payout_transfers t where t.uid = p_uid and t.status = 'success';
  select coalesce(sum(t.amount), 0) into v_in_flight
    from public.payout_transfers t where t.uid = p_uid and t.status in ('queued', 'processing');
  select coalesce(jsonb_agg(row_to_json(r) order by r."createdAt" desc), '[]'::jsonb) into v_recent
    from (
      select t.id, t.order_id as "orderId", t.amount, t.status, t.reference,
             t.reason, t.created_at as "createdAt"
        from public.payout_transfers t
       where t.uid = p_uid
       order by t.created_at desc
       limit 10
    ) r;
  return jsonb_build_object(
    'released', round(v_released, 2),
    'paid', round(v_paid, 2),
    'inFlight', round(v_in_flight, 2),
    'available', round(greatest(0, v_released - v_paid - v_in_flight), 2),
    'transfers', v_recent
  );
end;
$$;

-- ------------------------------------------------------- inspection window release
-- The hands-free half of the engine: an order the buyer never confirms is
-- released after the inspection window, provided nobody opened a dispute. A
-- dispute freezes the order, so it can never be released by this sweep.
create or replace function public.escrow_auto_release(p_hours integer default 72)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_order record;
  v_released integer := 0;
  v_queued integer := 0;
  v_queue jsonb;
begin
  if p_hours < 1 then
    raise exception 'The inspection window must be at least one hour.';
  end if;
  for v_order in
    select o.id, o.data
      from public.orders o
     where o.status = 'DISPATCHED_IN_TRANSIT'
       and jsonb_typeof(o.data -> 'dispute') is distinct from 'object'
       and coalesce((o.data -> 'dispatch' ->> 'submittedAt')::timestamptz, o.updated_at)
           < now() - make_interval(hours => p_hours)
     order by o.updated_at
     limit 200
  loop
    update public.orders
       set data = (v_order.data - 'id') || jsonb_build_object(
             'status', 'COMPLETED_RELEASED',
             'releasedAt', now(),
             'releasedBy', 'inspection_window',
             'autoReleased', true,
             'updatedAt', now()
           ),
           updated_at = now()
     where id = v_order.id;
    perform public.escrow_notify(
      v_order.data ->> 'sellerUid', 'funds_released', 'Inspection window closed',
      'NGN ' || to_char(coalesce(nullif(v_order.data ->> 'price', '')::numeric, 0), 'FM999,999,999')
        || ' for ' || coalesce(v_order.data ->> 'productTitle', 'your item') || ' is released to you.',
      '/dashboard/wallet'
    );
    perform public.escrow_notify(
      v_order.data ->> 'buyerUid', 'funds_released', 'Inspection window closed',
      'You did not confirm ' || coalesce(v_order.data ->> 'productTitle', 'this order')
        || ' within the inspection window, so the vendor has been paid. Open a dispute now if something is wrong.',
      '/order/' || v_order.id
    );
    v_released := v_released + 1;
    v_queue := public.payout_queue_order(v_order.id);
    if coalesce((v_queue ->> 'ok')::boolean, false) then
      v_queued := v_queued + 1;
    end if;
  end loop;
  -- Orders released before this engine existed still need their payout queued.
  v_queue := public.payout_backfill(50);
  return jsonb_build_object(
    'ok', true,
    'released', v_released,
    'queued', v_queued,
    'windowHours', p_hours,
    'backfill', v_queue
  );
end;
$$;

-- ------------------------------------------------------------- backfill
-- Orders released before the engine existed, or released while the vendor had
-- no verified account, are owed a payout too. This queues every released order
-- that has no live transfer, and skips the ones still waiting on a recipient.
create or replace function public.payout_backfill(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_order record;
  v_result jsonb;
  v_queued integer := 0;
  v_skipped integer := 0;
begin
  for v_order in
    select o.id
      from public.orders o
     where o.status = 'COMPLETED_RELEASED'
       and jsonb_typeof(o.data -> 'dispute') is distinct from 'object'
       and not exists (
         select 1 from public.payout_transfers t
          where t.order_id = o.id and t.status in ('queued', 'processing', 'success')
       )
     order by o.updated_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
  loop
    v_result := public.payout_queue_order(v_order.id);
    if coalesce((v_result ->> 'ok')::boolean, false) then
      v_queued := v_queued + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'queued', v_queued, 'skipped', v_skipped);
end;
$$;

-- --------------------------------------------------------------- permissions
revoke all on function public.payout_save_recipient(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.payout_account_for(text) from public, anon, authenticated;
revoke all on function public.payout_queue_order(text) from public, anon, authenticated;
revoke all on function public.payout_queue_balance(text, numeric) from public, anon, authenticated;
revoke all on function public.payout_claim_next(text) from public, anon, authenticated;
revoke all on function public.payout_mark_transfer(text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.payout_summary(text) from public, anon, authenticated;
revoke all on function public.payout_backfill(integer) from public, anon, authenticated;
revoke all on function public.escrow_auto_release(integer) from public, anon, authenticated;

grant execute on function public.payout_save_recipient(text, text, text, text, text, text) to service_role;
grant execute on function public.payout_account_for(text) to service_role;
grant execute on function public.payout_queue_order(text) to service_role;
grant execute on function public.payout_queue_balance(text, numeric) to service_role;
grant execute on function public.payout_claim_next(text) to service_role;
grant execute on function public.payout_mark_transfer(text, text, text, text, jsonb) to service_role;
grant execute on function public.payout_summary(text) to service_role;
grant execute on function public.payout_backfill(integer) to service_role;
grant execute on function public.escrow_auto_release(integer) to service_role;

-- ------------------------------------------------------------- sweep token
-- The scheduled sweep has to prove it is the platform and not a browser. The
-- project's service-role key is not available to pg_cron, so the sweep carries a
-- random token that lives in this table: the cron job reads it server-side and
-- the Edge Function compares it with its own read. Nothing secret leaves the
-- database.
create table if not exists public.payout_sweep_token (
  id integer primary key default 1,
  token text not null,
  created_at timestamptz not null default now()
);

alter table public.payout_sweep_token enable row level security;

insert into public.payout_sweep_token (id, token)
values (1, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (id) do nothing;

revoke all on public.payout_sweep_token from public, anon, authenticated;
grant select on public.payout_sweep_token to service_role;

-- ------------------------------------------------------------------ automation
-- Two jobs, fifteen minutes apart from the hour:
--
--   swiftfind-auto-release  pure SQL: closes the inspection window and queues
--                           the payouts for the orders it releases.
--   swiftfind-payout-sweep  HTTP: asks the Edge Function to send whatever is
--                           queued, carrying the token from
--                           public.payout_sweep_token. No secret is stored in
--                           cron.job.
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'swiftfind-auto-release';
  perform cron.schedule('swiftfind-auto-release', '*/15 * * * *', 'select public.escrow_auto_release();');
end $$;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'swiftfind-payout-sweep';
  perform cron.schedule('swiftfind-payout-sweep', '*/15 * * * *', $job$
    select net.http_post(
      url := 'https://smrympbavogsjzauzudq.supabase.co/functions/v1/paystack-payout',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        -- The publishable key is already public (it ships in supabase/config.js);
        -- it only gets the request past the functions gateway.
        'apikey', 'sb_publishable_qrcDMVb1NgHFsl089hhmnw_9wvUzwf7',
        -- The real authorisation: a random token only the database and the
        -- function can read.
        'x-sweep-token', (select token from public.payout_sweep_token where id = 1)
      ),
      body := '{"action":"sweep","limit":20}'::jsonb,
      timeout_milliseconds := 20000
    );
  $job$);
end $$;
