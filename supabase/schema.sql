-- SwiftFind HQ — Supabase schema, indexes and RLS.
-- Paste this whole file into the Supabase SQL Editor once.
-- Tables keep the full Firestore document in `data` so no field is lost, while
-- generated columns make the hot filters and search indexable by PostgREST.

create extension if not exists pg_trgm;

create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'swiftfindhq@gmail.com';
$$;

-- WhatsApp is a capability, not a requirement: a shop with a landline keeps its
-- row and the cards fall back to a call action. Only a mobile number for the
-- number's own country can chat, so landlines (Lagos 01-…, Onitsha 046-…,
-- Accra 030-…), toll-free lines (0700/0800), short codes and unknown formats
-- are all false. This mirrors scripts/whatsapp-number.mjs, which the browser,
-- the feed builder and the audit script share.
create table if not exists public.mobile_number_rules (
  cc text primary key,
  lengths integer[] not null,
  mobile text[] not null,
  blocked text[] not null default '{}'
);

insert into public.mobile_number_rules (cc, lengths, mobile, blocked) values
  ('234', '{10}', '{70,80,81,90,91}', '{700,800}'),
  ('233', '{9}', '{20,23,24,25,26,27,28,29,50,53,54,55,56,57,59}', '{}'),
  ('244', '{9}', '{9}', '{}'),
  ('237', '{9}', '{5,6}', '{}'),
  ('243', '{9}', '{8,9}', '{}'),
  ('242', '{9}', '{0,5,6}', '{}'),
  ('250', '{9}', '{7}', '{}'),
  ('20', '{10}', '{10,11,12,15}', '{}'),
  ('213', '{9}', '{5,6,7}', '{}'),
  ('224', '{9}', '{6}', '{}'),
  ('225', '{8,10}', '{0,5,7}', '{}'),
  ('229', '{8,10}', '{0,9}', '{}'),
  ('226', '{8}', '{5,6,7}', '{}'),
  ('235', '{8}', '{6,9}', '{}'),
  ('267', '{8}', '{7}', '{}'),
  ('257', '{8}', '{6,7}', '{}'),
  ('220', '{7}', '{2,3,5,6,7,9}', '{}'),
  ('251', '{9}', '{7,9}', '{}'),
  ('240', '{9}', '{2,3,5}', '{}'),
  ('238', '{7}', '{5,9}', '{}'),
  ('291', '{7}', '{7}', '{}'),
  ('269', '{7}', '{3,4,7}', '{}'),
  ('253', '{8}', '{7}', '{}'),
  ('241', '{8}', '{6,7}', '{}'),
  ('254', '{9}', '{1,7}', '{}'),
  ('27', '{9}', '{6,7,8}', '{}'),
  ('255', '{9}', '{6,7}', '{}'),
  ('256', '{9}', '{3,7}', '{}'),
  ('260', '{9}', '{5,7,9}', '{}'),
  ('263', '{9}', '{7}', '{}'),
  ('258', '{9}', '{8}', '{}'),
  ('221', '{9}', '{7}', '{}'),
  ('223', '{8}', '{6,7,8,9}', '{}'),
  ('227', '{8}', '{8,9}', '{}'),
  ('228', '{8}', '{7,9}', '{}'),
  ('232', '{8}', '{2,3,4,5,6,7,8,9}', '{22}'),
  ('231', '{8}', '{5,7,8}', '{}'),
  ('265', '{9}', '{3,8,9}', '{}'),
  ('264', '{9}', '{6,8}', '{}'),
  ('266', '{8}', '{5,6}', '{}'),
  ('268', '{8}', '{6,7}', '{}'),
  ('261', '{9}', '{3}', '{}'),
  ('230', '{8}', '{5}', '{}'),
  ('222', '{8}', '{2,4}', '{}'),
  ('245', '{9}', '{6,9}', '{}'),
  ('239', '{7}', '{9}', '{}'),
  ('249', '{9}', '{1,9}', '{}'),
  ('211', '{9}', '{9}', '{}'),
  ('216', '{8}', '{2,5,9}', '{}'),
  ('218', '{9}', '{9}', '{}'),
  ('212', '{9}', '{6,7}', '{}')
on conflict (cc) do update
  set lengths = excluded.lengths,
      mobile = excluded.mobile,
      blocked = excluded.blocked;

create or replace function public.number_supports_whatsapp(raw text)
returns boolean
language sql
immutable
as $$
  with digits as (
    select regexp_replace(coalesce(raw, ''), '\D', '', 'g') as value
  ), normalised as (
    select case
      when value like '00%' then substr(value, 3)
      when value ~ '^0(70|80|81|90|91)[0-9]{8}$' then '234' || substr(value, 2)
      when value ~ '^2340[0-9]{10,11}$' then '234' || substr(value, 5)
      else value
    end as value
    from digits
  ), matched as (
    select n.value as digits, r.*
    from normalised n
    join public.mobile_number_rules r
      on n.value like r.cc || '%' and length(n.value) > length(r.cc)
    order by length(r.cc) desc
    limit 1
  )
  select coalesce((
    select case
      when length(m.digits) - length(m.cc) = any (m.lengths)
        and exists (
          select 1 from unnest(m.mobile) prefix
          where substr(m.digits, length(m.cc) + 1) like prefix || '%'
        )
        and not exists (
          select 1 from unnest(m.blocked) blocked
          where substr(m.digits, length(m.cc) + 1) like blocked || '%'
        )
      then true
      else false
    end
    from matched m
  ), false);
$$;

-- The listing-level decision the cards, the detail sheet and the router share.
-- A number alone is not enough: the importer only validates Nigerian mobiles,
-- so a foreign listing chats only after its owner saves the number (which sets
-- hasWhatsApp: true). Everything else falls back to "Call Business".
create or replace function public.listing_has_whatsapp(doc jsonb)
returns boolean
language sql
immutable
as $$
  with numbers as (
    select nullif(doc->>'whatsapp', '') as whatsapp, nullif(doc->>'phone', '') as phone
  ), digits as (
    select regexp_replace(coalesce(whatsapp, ''), '\D', '', 'g') as whatsapp_digits,
           regexp_replace(coalesce(phone, ''), '\D', '', 'g') as phone_digits
    from numbers
  )
  select case
    when lower(coalesce(doc->>'hasWhatsApp', '')) = 'false' then false
    when lower(coalesce(doc->>'whatsappStatus', '')) in ('not_working', 'inactive', 'unverified', 'reported_not_working') then false
    when not (public.number_supports_whatsapp(whatsapp) or public.number_supports_whatsapp(phone)) then false
    when lower(coalesce(doc->>'hasWhatsApp', '')) = 'true' then true
    when public.number_supports_whatsapp(whatsapp) and digits.whatsapp_digits like '234%' then true
    when public.number_supports_whatsapp(phone) and digits.phone_digits like '234%' then true
    else false
  end
  from numbers, digits;
$$;

-- A dialler can reach a landline or a mobile, so the call action accepts any
-- plausible number. Mirrors callablePhoneNumber() in scripts/whatsapp-number.mjs.
create or replace function public.number_is_callable(raw text)
returns boolean
language sql
immutable
as $$
  select regexp_replace(coalesce(raw, ''), '\D', '', 'g') ~ '^[0-9]{7,15}$';
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- businesses
-- ---------------------------------------------------------------------------
create table if not exists public.businesses (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text generated always as (coalesce(data->>'name', '')) stored,
  slug text generated always as (coalesce(data->>'slug', '')) stored,
  category text generated always as (coalesce(data->>'category', '')) stored,
  city text generated always as (coalesce(data->>'city', '')) stored,
  hub text generated always as (coalesce(data->>'hub', '')) stored,
  state text generated always as (coalesce(data->>'state', '')) stored,
  country text generated always as (coalesce(data->>'country', '')) stored,
  country_code text generated always as (coalesce(data->>'countryCode', '')) stored,
  phone text generated always as (coalesce(data->>'phone', '')) stored,
  whatsapp text generated always as (coalesce(data->>'whatsapp', '')) stored,
  -- WhatsApp is a capability, not a requirement: a landline-only shop keeps
  -- its row and the cards fall back to "Call Business". An explicit
  -- `hasWhatsApp: false` or a not-working status always wins, and a stale
  -- `hasWhatsApp: true` cannot force a chat button onto a landline.
  has_whatsapp boolean generated always as (
    public.listing_has_whatsapp(data)
  ) stored,
  address text generated always as (coalesce(data->>'address', '')) stored,
  description text generated always as (coalesce(data->>'description', '')) stored,
  owner_uid text generated always as (coalesce(data->>'ownerUid', '')) stored,
  trust_status text generated always as (coalesce(data->>'trust_status', 'unverified')) stored,
  verification_level text generated always as (coalesce(data->>'verification_level', 'standard')) stored,
  verification_type text generated always as (coalesce(data->>'verification_type', '')) stored,
  cac text generated always as (coalesce(data->>'cac', '')) stored,
  outreach_status text generated always as (coalesce(data->>'outreachStatus', 'uncontacted')) stored,
  is_top_verified boolean generated always as (coalesce(nullif(data->>'isTopVerified', '')::boolean, nullif(data->>'top_verified', '')::boolean, false)) stored,
  verified boolean generated always as (coalesce(nullif(data->>'verified', '')::boolean, nullif(data->>'is_verified', '')::boolean, false)) stored,
  claimed boolean generated always as (coalesce(nullif(data->>'claimed', '')::boolean, nullif(data->>'is_claimed', '')::boolean, false)) stored,
  rating_average numeric(3,2) generated always as (coalesce(nullif(data->>'ratingAverage', '')::numeric, nullif(data->>'rating_average', '')::numeric, 0)) stored,
  review_count integer generated always as (coalesce(nullif(data->>'reviewCount', '')::integer, 0)) stored,
  search_vector tsvector generated always as (
    to_tsvector('simple',
      coalesce(data->>'name', '') || ' ' ||
      coalesce(data->>'category', '') || ' ' ||
      coalesce(data->>'city', '') || ' ' ||
      coalesce(data->>'hub', '') || ' ' ||
      coalesce(data->>'address', '') || ' ' ||
      coalesce(data->>'description', '')
    )
  ) stored
);


-- Columns added after the first migration. `create table if not exists` skips
-- an existing table, so these statements are what upgrades the live project.
-- They run before the indexes because an index on a missing column aborts the
-- whole paste.
-- A generated column cannot change its expression in place, so the rule above
-- is applied by dropping and re-adding it. It is derived data: the rebuild is
-- instant and the index below is recreated in the same paste.
alter table public.businesses drop column if exists has_whatsapp;
alter table public.businesses
  add column has_whatsapp boolean generated always as (
    public.listing_has_whatsapp(data)
  ) stored;

create index if not exists businesses_slug_idx on public.businesses (slug);
create index if not exists businesses_category_idx on public.businesses (category);
create index if not exists businesses_city_idx on public.businesses (city);
create index if not exists businesses_country_idx on public.businesses (country);
create index if not exists businesses_country_city_category_idx on public.businesses (country, city, category);
create index if not exists businesses_trust_status_idx on public.businesses (trust_status);
create index if not exists businesses_top_verified_idx on public.businesses (is_top_verified);
create index if not exists businesses_outreach_status_idx on public.businesses (outreach_status);
create index if not exists businesses_has_whatsapp_idx on public.businesses (has_whatsapp);
create index if not exists businesses_created_at_idx on public.businesses (created_at desc);
create index if not exists businesses_search_idx on public.businesses using gin (search_vector);
create index if not exists businesses_name_trgm_idx on public.businesses using gin (name gin_trgm_ops);

drop trigger if exists businesses_touch_updated_at on public.businesses;
create trigger businesses_touch_updated_at before update on public.businesses
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- products
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'business_id', '')) stored,
  seller_uid text generated always as (coalesce(data->>'sellerUid', '')) stored,
  status text generated always as (coalesce(data->>'status', 'active')) stored,
  category text generated always as (coalesce(data->>'category', '')) stored,
  city text generated always as (coalesce(data->>'city', '')) stored,
  condition text generated always as (coalesce(data->>'condition', '')) stored,
  name text generated always as (coalesce(data->>'name', '')) stored,
  price text generated always as (coalesce(data->>'price', '')) stored,
  search_vector tsvector generated always as (
    to_tsvector('simple',
      coalesce(data->>'name', '') || ' ' ||
      coalesce(data->>'description', '') || ' ' ||
      coalesce(data->>'category', '') || ' ' ||
      coalesce(data->>'city', '')
    )
  ) stored
);

create index if not exists products_business_id_idx on public.products (business_id);
create index if not exists products_seller_uid_idx on public.products (seller_uid);
create index if not exists products_status_idx on public.products (status);
create index if not exists products_category_idx on public.products (category);
create index if not exists products_city_idx on public.products (city);
create index if not exists products_created_at_idx on public.products (created_at desc);
create index if not exists products_search_idx on public.products using gin (search_vector);

drop trigger if exists products_touch_updated_at on public.products;
create trigger products_touch_updated_at before update on public.products
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- claims, reviews, reports
-- ---------------------------------------------------------------------------
create table if not exists public.claim_requests (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  claimant_uid text generated always as (coalesce(data->>'claimantUid', '')) stored,
  claimant_name text generated always as (coalesce(data->>'claimantName', '')) stored,
  claimant_phone text generated always as (coalesce(data->>'claimantPhone', '')) stored,
  claimant_role text generated always as (coalesce(data->>'claimantRole', '')) stored,
  status text generated always as (coalesce(data->>'status', 'pending')) stored
);
create index if not exists claim_requests_business_id_idx on public.claim_requests (business_id);
create index if not exists claim_requests_claimant_uid_idx on public.claim_requests (claimant_uid);
create index if not exists claim_requests_status_idx on public.claim_requests (status);
create index if not exists claim_requests_created_at_idx on public.claim_requests (created_at desc);

create table if not exists public.business_reviews (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  reviewer_uid text generated always as (coalesce(data->>'reviewerUid', '')) stored,
  rating integer generated always as (coalesce(nullif(data->>'rating', '')::integer, 0)) stored,
  status text generated always as (coalesce(data->>'status', 'published')) stored
);
create index if not exists business_reviews_business_id_idx on public.business_reviews (business_id);
create index if not exists business_reviews_created_at_idx on public.business_reviews (created_at desc);

create table if not exists public.listing_reports (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  reporter_uid text generated always as (coalesce(data->>'reporterUid', '')) stored,
  reason text generated always as (coalesce(data->>'reason', '')) stored,
  status text generated always as (coalesce(data->>'status', 'new')) stored
);
create index if not exists listing_reports_business_id_idx on public.listing_reports (business_id);
create index if not exists listing_reports_status_idx on public.listing_reports (status);
create index if not exists listing_reports_created_at_idx on public.listing_reports (created_at desc);

-- ---------------------------------------------------------------------------
-- KYC and seller identity
-- ---------------------------------------------------------------------------
create table if not exists public.seller_kyc (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  uid text generated always as (coalesce(data->>'uid', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored,
  nin_hash text generated always as (coalesce(data->>'nin_hash', '')) stored
);
create index if not exists seller_kyc_uid_idx on public.seller_kyc (uid);
create index if not exists seller_kyc_status_idx on public.seller_kyc (status);

create table if not exists public.kyc_submissions (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  uid text generated always as (coalesce(data->>'uid', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored,
  nin_hash text generated always as (coalesce(data->>'nin_hash', '')) stored
);
create index if not exists kyc_submissions_uid_idx on public.kyc_submissions (uid);
create index if not exists kyc_submissions_status_idx on public.kyc_submissions (status);

create table if not exists public.nin_registry (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  uid text generated always as (coalesce(data->>'uid', '')) stored
);
create index if not exists nin_registry_uid_idx on public.nin_registry (uid);

create table if not exists public.business_contact_claims (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  claimant_uid text generated always as (coalesce(data->>'claimantUid', '')) stored,
  phone_hash text generated always as (coalesce(data->>'phoneHash', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored
);
create index if not exists business_contact_claims_business_id_idx on public.business_contact_claims (business_id);
create index if not exists business_contact_claims_claimant_uid_idx on public.business_contact_claims (claimant_uid);

-- ---------------------------------------------------------------------------
-- events, leads and admin metrics
-- ---------------------------------------------------------------------------
create table if not exists public.business_engagement_events (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  type text generated always as (coalesce(data->>'type', '')) stored
);
create index if not exists business_engagement_events_business_id_idx on public.business_engagement_events (business_id);
create index if not exists business_engagement_events_created_at_idx on public.business_engagement_events (created_at desc);

create table if not exists public.buyer_inquiry_events (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  type text generated always as (coalesce(data->>'type', '')) stored
);
create index if not exists buyer_inquiry_events_business_id_idx on public.buyer_inquiry_events (business_id);
create index if not exists buyer_inquiry_events_created_at_idx on public.buyer_inquiry_events (created_at desc);

create table if not exists public.buyer_requests (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status text generated always as (coalesce(data->>'status', '')) stored,
  city text generated always as (coalesce(data->>'city', '')) stored,
  category text generated always as (coalesce(data->>'category', '')) stored
);
create index if not exists buyer_requests_status_idx on public.buyer_requests (status);
create index if not exists buyer_requests_created_at_idx on public.buyer_requests (created_at desc);

create table if not exists public.vendor_notifications (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored,
  type text generated always as (coalesce(data->>'type', '')) stored
);
create index if not exists vendor_notifications_business_id_idx on public.vendor_notifications (business_id);
create index if not exists vendor_notifications_status_idx on public.vendor_notifications (status);
create index if not exists vendor_notifications_created_at_idx on public.vendor_notifications (created_at desc);

create table if not exists public.platform_metrics (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.claim_otp_requests (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  phone text generated always as (coalesce(data->>'phone', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored
);
create index if not exists claim_otp_requests_business_id_idx on public.claim_otp_requests (business_id);

create table if not exists public.claim_verifications (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  claimant_uid text generated always as (coalesce(data->>'claimantUid', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored
);
create index if not exists claim_verifications_business_id_idx on public.claim_verifications (business_id);

create table if not exists public.buyer_request_rate_limits (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Aggregate buyer-lead counters for the admin overview. buyer_requests stays
-- admin-only under RLS, so the browser can only ask for the totals: a count and
-- a lead sum, never a row.
-- ---------------------------------------------------------------------------
create or replace function public.platform_buyer_totals()
returns table (total_requests bigint, total_leads bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::bigint,
         coalesce(sum(
           case
             when coalesce(data->>'matchedVendors', '') ~ '^[0-9]+$'
               then (data->>'matchedVendors')::int
             else 0
           end
         ), 0)::bigint
  from public.buyer_requests;
$$;

revoke all on function public.platform_buyer_totals() from public;
grant execute on function public.platform_buyer_totals() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Atomic write helper used by the `db` Edge Function.
-- Only the service role may call it; anon clients can never reach it.
-- ---------------------------------------------------------------------------
create or replace function public.apply_db_ops(p_ops jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  op jsonb;
  tbl text;
  row_id text;
  patch jsonb;
  result jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_ops) <> 'array' then
    raise exception 'p_ops must be a JSON array';
  end if;
  for op in select * from jsonb_array_elements(p_ops) loop
    tbl := op->>'table';
    if tbl is null or not (tbl = any (array[
      'businesses','products','claim_requests','business_reviews','listing_reports',
      'seller_kyc','kyc_submissions','nin_registry','business_contact_claims',
      'business_engagement_events','buyer_inquiry_events','buyer_requests',
      'vendor_notifications','platform_metrics','claim_otp_requests',
      'claim_verifications','buyer_request_rate_limits'
    ])) then
      raise exception 'unknown table %', tbl;
    end if;
    row_id := op->>'id';
    if row_id is null or row_id = '' then
      raise exception 'id is required';
    end if;
    patch := coalesce(op->'data', '{}'::jsonb);

    if op->>'type' = 'set' then
      execute format(
        'insert into public.%I (id, data, created_at, updated_at)
         values ($1, $2, now(), now())
         on conflict (id) do update
         set data = case when $3 then public.%I.data || excluded.data else excluded.data end,
             updated_at = now()',
        tbl, tbl
      ) using row_id, patch, coalesce((op->>'merge')::boolean, false);
    elsif op->>'type' = 'update' then
      execute format(
        'update public.%I set data = data || $2, updated_at = now() where id = $1',
        tbl
      ) using row_id, patch;
    elsif op->>'type' = 'delete' then
      execute format('delete from public.%I where id = $1', tbl) using row_id;
    else
      raise exception 'unknown op type %', op->>'type';
    end if;
    result := result || jsonb_build_array(jsonb_build_object('table', tbl, 'id', row_id));
  end loop;
  return result;
end;
$$;

revoke all on function public.apply_db_ops(jsonb) from public;
grant execute on function public.apply_db_ops(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.businesses enable row level security;
alter table public.products enable row level security;
alter table public.claim_requests enable row level security;
alter table public.business_reviews enable row level security;
alter table public.listing_reports enable row level security;
alter table public.seller_kyc enable row level security;
alter table public.kyc_submissions enable row level security;
alter table public.nin_registry enable row level security;
alter table public.business_contact_claims enable row level security;
alter table public.business_engagement_events enable row level security;
alter table public.buyer_inquiry_events enable row level security;
alter table public.buyer_requests enable row level security;
alter table public.vendor_notifications enable row level security;
alter table public.platform_metrics enable row level security;
alter table public.claim_otp_requests enable row level security;
alter table public.claim_verifications enable row level security;
alter table public.buyer_request_rate_limits enable row level security;

-- Public catalogue reads.
drop policy if exists businesses_public_read on public.businesses;
create policy businesses_public_read on public.businesses for select using (true);

drop policy if exists products_public_read on public.products;
create policy products_public_read on public.products for select using (true);

drop policy if exists reviews_public_read on public.business_reviews;
create policy reviews_public_read on public.business_reviews for select using (true);

drop policy if exists platform_metrics_public_read on public.platform_metrics;
create policy platform_metrics_public_read on public.platform_metrics for select using (true);

-- Public submissions. These only allow inserts; reads stay admin/owner-only.
drop policy if exists claim_requests_public_insert on public.claim_requests;
create policy claim_requests_public_insert on public.claim_requests
for insert with check (status = 'pending' and claimant_uid <> '');

drop policy if exists buyer_requests_public_insert on public.buyer_requests;
create policy buyer_requests_public_insert on public.buyer_requests
for insert with check (status in ('routed', 'awaiting_vendors'));

drop policy if exists vendor_notifications_public_insert on public.vendor_notifications;
create policy vendor_notifications_public_insert on public.vendor_notifications
for insert with check (status = 'queued');

drop policy if exists listing_reports_public_insert on public.listing_reports;
create policy listing_reports_public_insert on public.listing_reports
for insert with check (status = 'new');

drop policy if exists business_reviews_public_insert on public.business_reviews;
create policy business_reviews_public_insert on public.business_reviews
for insert with check (rating between 1 and 5);

-- "Report No WhatsApp" — buyers tell us a chat number is dead. Two distinct
-- reporters, the shop owner or an admin flip the listing to "Call Business";
-- the reporter's own card switches immediately through the client cache.
create table if not exists public.whatsapp_reports (
  id text primary key default gen_random_uuid()::text,
  business_id text not null,
  reporter text not null,
  created_at timestamptz not null default now(),
  unique (business_id, reporter)
);

alter table public.whatsapp_reports enable row level security;

create or replace function public.report_whatsapp_not_working(p_business_id text, p_reporter text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  row_data jsonb;
  reports integer;
  is_owner boolean;
  is_admin boolean;
  should_flip boolean;
begin
  if coalesce(p_business_id, '') = '' then
    return jsonb_build_object('flipped', false, 'reports', 0, 'reason', 'missing_business');
  end if;
  select data into row_data from public.businesses where id = p_business_id;
  if row_data is null then
    return jsonb_build_object('flipped', false, 'reports', 0, 'reason', 'unknown_business');
  end if;

  insert into public.whatsapp_reports (business_id, reporter)
  values (p_business_id, left(coalesce(nullif(p_reporter, ''), 'anonymous'), 120))
  on conflict (business_id, reporter) do nothing;

  select count(distinct reporter) into reports
  from public.whatsapp_reports where business_id = p_business_id;

  is_owner := coalesce(row_data->>'ownerUid', '') <> ''
    and coalesce(row_data->>'ownerUid', '') = coalesce(p_reporter, '');
  is_admin := coalesce(auth.jwt() ->> 'email', '') = 'swiftfindhq@gmail.com';
  should_flip := coalesce(row_data->>'hasWhatsApp', '') <> 'false'
    and (reports >= 2 or is_owner or is_admin);

  if should_flip then
    update public.businesses
    set data = data
      || jsonb_build_object('hasWhatsApp', false)
      || jsonb_build_object('whatsappStatus', 'reported_not_working')
      || jsonb_build_object('whatsappReportedAt', now())
    where id = p_business_id;
  end if;

  return jsonb_build_object('flipped', should_flip, 'reports', reports);
end;
$$;

revoke all on function public.report_whatsapp_not_working(text, text) from public;
grant execute on function public.report_whatsapp_not_working(text, text) to anon, authenticated;

drop policy if exists engagement_public_insert on public.business_engagement_events;
create policy engagement_public_insert on public.business_engagement_events
for insert with check (type in ('profile_view', 'whatsapp_click', 'call_click', 'inquiry'));

drop policy if exists inquiry_public_insert on public.buyer_inquiry_events;
create policy inquiry_public_insert on public.buyer_inquiry_events
for insert with check (type is not null);

-- Admin writes. The existing admin account is Firebase Auth, so the browser
-- calls the `db` Edge Function with a Firebase ID token. The function verifies
-- that token and uses the service role. These policies additionally support a
-- future Supabase Auth admin session with the same email.
do $$
declare
  t text;
begin
  foreach t in array array[
    'businesses','products','claim_requests','business_reviews','listing_reports',
    'seller_kyc','kyc_submissions','nin_registry','business_contact_claims',
    'business_engagement_events','buyer_inquiry_events','buyer_requests',
    'vendor_notifications','platform_metrics','claim_otp_requests',
    'claim_verifications','buyer_request_rate_limits'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t
    );
  end loop;
end;
$$;

grant usage on schema public to anon, authenticated;
grant select on public.businesses, public.products, public.business_reviews, public.platform_metrics to anon, authenticated;
grant insert on public.claim_requests, public.buyer_requests, public.vendor_notifications,
  public.listing_reports, public.business_reviews, public.business_engagement_events,
  public.buyer_inquiry_events to anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Plans, lead attribution and automated verification (2026-12-30)
-- ---------------------------------------------------------------------------
-- The directory, claiming and the Tier 1 badge stay free. These columns and
-- tables add the paid "Top Verified" tier, per-shop lead credits, attributed
-- lead events and the automation the founder no longer has to do by hand.
--
-- The plan columns are real columns, not generated ones: `data` is the read
-- model the browser already consumes, so `businesses_sync_plan_state()` mirrors
-- the columns into `data` on every write. A client patch that tries to set
-- `planTier` in `data` is overwritten by the column value on the next write,
-- and only the service role can change the columns.

alter table public.businesses
  add column if not exists plan_tier text not null default 'free';
alter table public.businesses
  add column if not exists subscription_expires_at timestamptz;
alter table public.businesses
  add column if not exists lead_credits_balance integer not null default 3;
alter table public.businesses
  add column if not exists lead_credits_reset_at timestamptz;
alter table public.businesses
  add column if not exists missed_leads_count integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'businesses_plan_tier_check'
  ) then
    alter table public.businesses
      add constraint businesses_plan_tier_check
      check (plan_tier in ('free', 'top_verified', 'enterprise'));
  end if;
end $$;

create index if not exists businesses_plan_tier_idx on public.businesses (plan_tier);
create index if not exists businesses_subscription_expires_idx
  on public.businesses (subscription_expires_at);
create index if not exists businesses_lead_credits_idx
  on public.businesses (lead_credits_balance);

-- Column -> document mirror. `data` stays the single shape the browser reads,
-- while the columns stay the tamper-proof source the cron jobs and the payment
-- webhook act on.
create or replace function public.businesses_sync_plan_state()
returns trigger
language plpgsql
as $$
begin
  new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
    'planTier', new.plan_tier,
    'leadCreditsBalance', new.lead_credits_balance,
    'missedLeadsCount', new.missed_leads_count,
    'subscriptionExpiresAtMs', case
      when new.subscription_expires_at is null then null
      else (extract(epoch from new.subscription_expires_at) * 1000)::bigint
    end
  );
  return new;
end;
$$;

drop trigger if exists businesses_sync_plan_state on public.businesses;
create trigger businesses_sync_plan_state
before insert or update on public.businesses
for each row execute function public.businesses_sync_plan_state();

-- One row per lead a buyer sends a shop. `charged_credit` is true when the lead
-- consumed one of the shop's free broadcast credits.
create table if not exists public.lead_events (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  lead_type text generated always as (coalesce(data->>'leadType', '')) stored,
  buyer_query text generated always as (coalesce(data->>'buyerQuery', '')) stored,
  city text generated always as (coalesce(data->>'city', '')) stored,
  category text generated always as (coalesce(data->>'category', '')) stored,
  source text generated always as (coalesce(data->>'source', '')) stored,
  tracking_ref text generated always as (coalesce(data->>'trackingRef', '')) stored,
  charged_credit boolean generated always as (
    coalesce(nullif(data->>'chargedCredit', '')::boolean, false)
  ) stored
);
create index if not exists lead_events_business_id_idx on public.lead_events (business_id);
create index if not exists lead_events_created_at_idx on public.lead_events (created_at desc);
create index if not exists lead_events_type_idx on public.lead_events (lead_type);
create index if not exists lead_events_city_idx on public.lead_events (city);

-- A buyer request a shop could not be shown because it had no credits left.
-- The dashboard shows the count; the row carries the query for the upsell.
create table if not exists public.missed_leads (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  city text generated always as (coalesce(data->>'city', '')) stored,
  category text generated always as (coalesce(data->>'category', '')) stored,
  buyer_query text generated always as (coalesce(data->>'buyerQuery', '')) stored,
  reason text generated always as (coalesce(data->>'reason', 'no_credits')) stored,
  status text generated always as (coalesce(data->>'status', 'new')) stored,
  notified_at timestamptz
);
create index if not exists missed_leads_business_id_idx on public.missed_leads (business_id);
create index if not exists missed_leads_status_idx on public.missed_leads (status);
create index if not exists missed_leads_created_at_idx on public.missed_leads (created_at desc);

create table if not exists public.subscriptions (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  business_id text generated always as (coalesce(data->>'businessId', '')) stored,
  owner_uid text generated always as (coalesce(data->>'ownerUid', '')) stored,
  plan_tier text generated always as (coalesce(data->>'planTier', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored,
  provider text generated always as (coalesce(data->>'provider', '')) stored,
  provider_reference text generated always as (coalesce(data->>'providerReference', '')) stored,
  billing_interval text generated always as (coalesce(data->>'interval', 'monthly')) stored,
  amount numeric(12, 2) generated always as (
    coalesce(nullif(data->>'amount', '')::numeric, 0)
  ) stored,
  currency text generated always as (coalesce(data->>'currency', 'NGN')) stored,
  current_period_end_ms bigint generated always as (
    coalesce(nullif(data->>'currentPeriodEndMs', '')::bigint, 0)
  ) stored
);
create index if not exists subscriptions_business_id_idx on public.subscriptions (business_id);
create index if not exists subscriptions_owner_uid_idx on public.subscriptions (owner_uid);
create index if not exists subscriptions_status_idx on public.subscriptions (status);
create index if not exists subscriptions_reference_idx on public.subscriptions (provider_reference);

-- Every provider webhook, keyed by the provider's own event id so a retry can
-- never double-charge a plan.
create table if not exists public.payment_events (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  provider text generated always as (coalesce(data->>'provider', '')) stored,
  event_type text generated always as (coalesce(data->>'eventType', '')) stored,
  reference text generated always as (coalesce(data->>'reference', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored,
  amount numeric(12, 2) generated always as (
    coalesce(nullif(data->>'amount', '')::numeric, 0)
  ) stored
);
create index if not exists payment_events_reference_idx on public.payment_events (reference);
create index if not exists payment_events_created_at_idx on public.payment_events (created_at desc);

alter table public.lead_events enable row level security;
alter table public.missed_leads enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payment_events enable row level security;

drop policy if exists lead_events_public_insert on public.lead_events;
create policy lead_events_public_insert on public.lead_events
for insert with check (
  lead_type in ('whatsapp_click', 'call_click', 'broadcast_lead', 'profile_view')
  and business_id <> ''
);

-- Spend one free broadcast credit. Called by the buyer-request router when it
-- hands a lead to a shop; the shop's own dashboard never needs it.
create or replace function public.consume_lead_credit(
  p_business_id text,
  p_city text default '',
  p_category text default '',
  p_buyer_query text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remaining integer;
  v_plan text;
begin
  if coalesce(p_business_id, '') = '' then
    return jsonb_build_object('charged', false, 'reason', 'missing_business', 'balance', 0);
  end if;

  update public.businesses
  set lead_credits_balance = lead_credits_balance - 1,
      updated_at = now()
  where id = p_business_id
    and lead_credits_balance > 0
    and plan_tier <> 'enterprise'
  returning lead_credits_balance into v_remaining;

  if v_remaining is null then
    select plan_tier into v_plan from public.businesses where id = p_business_id;
    return jsonb_build_object(
      'charged', false,
      'reason', case when v_plan is null then 'unknown_business' else 'no_credits' end,
      'balance', 0
    );
  end if;

  insert into public.lead_events (id, data)
  values (
    'lead_' || replace(gen_random_uuid()::text, '-', ''),
    jsonb_build_object(
      'businessId', p_business_id,
      'leadType', 'broadcast_lead',
      'city', coalesce(p_city, ''),
      'category', coalesce(p_category, ''),
      'buyerQuery', left(coalesce(p_buyer_query, ''), 500),
      'source', 'buyer_request',
      'chargedCredit', true
    )
  );

  return jsonb_build_object('charged', true, 'balance', v_remaining);
end;
$$;

-- Record a buyer request a shop could not receive. Only shops that are really
-- out of credits get a row, one per shop and day, so a noisy client cannot
-- inflate the upsell counter.
create or replace function public.log_missed_lead(
  p_business_id text,
  p_city text default '',
  p_category text default '',
  p_buyer_query text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.businesses;
  v_id text;
  v_exists boolean;
begin
  if coalesce(p_business_id, '') = '' then
    return jsonb_build_object('logged', false, 'reason', 'missing_business');
  end if;
  select * into v_row from public.businesses where id = p_business_id;
  if not found then
    return jsonb_build_object('logged', false, 'reason', 'unknown_business');
  end if;
  if v_row.lead_credits_balance > 0 then
    return jsonb_build_object('logged', false, 'reason', 'has_credits');
  end if;

  v_id := 'missed_' || md5(p_business_id || '|' || current_date::text);
  v_exists := exists (select 1 from public.missed_leads where id = v_id);

  insert into public.missed_leads (id, data)
  values (
    v_id,
    jsonb_build_object(
      'businessId', p_business_id,
      'city', coalesce(p_city, ''),
      'category', coalesce(p_category, ''),
      'buyerQuery', left(coalesce(p_buyer_query, ''), 500),
      'reason', 'no_credits',
      'status', 'new'
    )
  )
  on conflict (id) do update
  set data = public.missed_leads.data || jsonb_build_object(
        'buyerQuery', excluded.data->>'buyerQuery',
        'city', excluded.data->>'city',
        'category', excluded.data->>'category'
      ),
      updated_at = now()
  where public.missed_leads.data->>'status' = 'new';

  -- One counter bump per shop and day, no matter how many buyers ask.
  if not v_exists then
    update public.businesses
    set missed_leads_count = missed_leads_count + 1,
        updated_at = now()
    where id = p_business_id;
  end if;

  return jsonb_build_object('logged', true, 'id', v_id, 'duplicate', v_exists);
end;
$$;

-- Turn a paid plan on. The webhook calls this through the service role; an
-- admin can call it by hand for a bank transfer. `p_reference` makes it
-- idempotent: the same payment can never extend a plan twice.
create or replace function public.grant_plan(
  p_business_id text,
  p_tier text default 'top_verified',
  p_days integer default 30,
  p_provider text default '',
  p_reference text default '',
  p_amount numeric default 0,
  p_interval text default 'monthly',
  p_owner_uid text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier text;
  v_days integer;
  v_expiry timestamptz;
  v_row public.businesses;
  v_until_ms bigint;
begin
  v_tier := case when p_tier in ('free', 'top_verified', 'enterprise') then p_tier else 'top_verified' end;
  v_days := greatest(1, least(coalesce(p_days, 30), 3660));

  select * into v_row from public.businesses where id = p_business_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_business');
  end if;
  if coalesce(p_reference, '') <> ''
     and exists (select 1 from public.payment_events where id = p_reference) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'tier', v_row.plan_tier);
  end if;

  v_expiry := greatest(coalesce(v_row.subscription_expires_at, now()), now())
    + make_interval(days => v_days);
  v_until_ms := (extract(epoch from v_expiry) * 1000)::bigint;

  update public.businesses
  set plan_tier = v_tier,
      subscription_expires_at = v_expiry,
      lead_credits_balance = case
        when v_tier = 'free' then lead_credits_balance
        else greatest(lead_credits_balance, 50)
      end,
      updated_at = now(),
      data = data || jsonb_build_object(
        'isTopVerified', v_tier <> 'free',
        'top_verified', v_tier <> 'free',
        'verified', true,
        'verifiedBadge', v_tier <> 'free',
        'tier1Verified', true,
        'verification_level', case
          when v_tier = 'free' then coalesce(data->>'verification_level', 'standard')
          else 'tier1'
        end,
        'trust_status', 'verified',
        'verifiedUntil', v_until_ms,
        'verifiedSince', coalesce(nullif(data->>'verifiedSince', ''), now()::text),
        'verificationSource', coalesce(nullif(data->>'verificationSource', ''), 'paid_plan'),
        'planTier', v_tier
      )
  where id = p_business_id;

  insert into public.subscriptions (id, data)
  values (
    'sub_' || md5(p_business_id || '|' || coalesce(p_reference, '') || '|' || now()::text),
    jsonb_build_object(
      'businessId', p_business_id,
      'ownerUid', coalesce(nullif(p_owner_uid, ''), v_row.owner_uid),
      'planTier', v_tier,
      'status', 'active',
      'provider', coalesce(p_provider, 'manual'),
      'providerReference', coalesce(p_reference, ''),
      'interval', coalesce(nullif(p_interval, ''), 'monthly'),
      'amount', coalesce(p_amount, 0),
      'currency', 'NGN',
      'currentPeriodEndMs', v_until_ms
    )
  );

  if coalesce(p_reference, '') <> '' then
    insert into public.payment_events (id, data)
    values (
      p_reference,
      jsonb_build_object(
        'provider', coalesce(p_provider, 'manual'),
        'eventType', 'plan_granted',
        'reference', p_reference,
        'status', 'success',
        'amount', coalesce(p_amount, 0),
        'businessId', p_business_id,
        'planTier', v_tier
      )
    )
    on conflict (id) do nothing;
  end if;

  return jsonb_build_object('ok', true, 'tier', v_tier, 'expiresAtMs', v_until_ms);
end;
$$;

-- Expire paid plans without touching the free listing. Runs daily.
create or replace function public.downgrade_expired_plans()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  with expired as (
    update public.businesses
    set plan_tier = 'free',
        updated_at = now(),
        data = data || jsonb_build_object(
          'isTopVerified', false,
          'top_verified', false,
          'verifiedBadge', false,
          'planTier', 'free',
          'trust_status', case
            when coalesce(data->>'suspended', '') = 'true' then 'suspended'
            else 'unverified'
          end,
          'planExpiredAt', now()::text
        )
    where plan_tier <> 'free'
      and subscription_expires_at is not null
      and subscription_expires_at < now()
    returning id
  )
  select count(*) into v_count from expired;

  -- `status` is generated from `data`, so only the document is written.
  update public.subscriptions
  set updated_at = now(),
      data = data || jsonb_build_object('status', 'expired')
  where status = 'active'
    and current_period_end_ms > 0
    and to_timestamp(current_period_end_ms / 1000.0) < now();

  return v_count;
end;
$$;

-- Queue the WhatsApp renewal reminders the founder used to send by hand: 7, 3
-- and 1 day before a badge or a paid plan lapses. Deterministic ids keep the
-- daily run idempotent.
create or replace function public.queue_renewal_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_days integer;
  v_row record;
begin
  foreach v_days in array array[7, 3, 1] loop
    for v_row in
      select b.id, b.name, b.phone, b.whatsapp, b.plan_tier,
             b.subscription_expires_at
      from public.businesses b
      where b.subscription_expires_at is not null
        and b.subscription_expires_at::date = (current_date + v_days)
        and coalesce(b.phone, '') <> ''
    loop
      insert into public.vendor_notifications (id, data)
      values (
        'renewal_' || md5(v_row.id || '|' || v_days::text || '|' || current_date::text),
        jsonb_build_object(
          'businessId', v_row.id,
          'businessName', v_row.name,
          'type', 'badge_renewal',
          'status', 'queued',
          'daysRemaining', v_days,
          'planTier', v_row.plan_tier,
          'expiresAtMs', (extract(epoch from v_row.subscription_expires_at) * 1000)::bigint,
          'message', format(
            'Hello %s, your SwiftFind %s expires in %s day(s). Your free listing stays live — renew to keep ★ Top Verified priority placement and unlimited urgent buyer broadcasts.',
            v_row.name, case when v_row.plan_tier = 'free' then 'verified badge' else 'Top Verified plan' end, v_days
          )
        )
      )
      on conflict (id) do nothing;
      if found then
        v_count := v_count + 1;
      end if;
    end loop;
  end loop;
  return v_count;
end;
$$;

-- Free shops get their three broadcast credits back at the start of each month.
create or replace function public.reset_monthly_lead_credits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.businesses
  set lead_credits_balance = 3,
      lead_credits_reset_at = now(),
      updated_at = now()
  where plan_tier = 'free'
    and (lead_credits_reset_at is null or lead_credits_reset_at < date_trunc('month', now()));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The founder's funnel, in one call: free signups -> Tier 1 verified -> leads
-- received -> paid upgrades -> MRR.
create or replace function public.platform_funnel_metrics()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total_listings', (select count(*) from public.businesses),
    'claimed_shops', (select count(*) from public.businesses where claimed or owner_uid <> ''),
    'tier1_verified', (select count(*) from public.businesses
      where verification_level = 'tier1' or verified),
    'top_verified', (select count(*) from public.businesses
      where is_top_verified and (subscription_expires_at is null or subscription_expires_at > now())),
    'paid_top_verified', (select count(*) from public.businesses where plan_tier = 'top_verified'),
    'enterprise', (select count(*) from public.businesses where plan_tier = 'enterprise'),
    'leads_30d', (select count(*) from public.lead_events
      where created_at > now() - interval '30 days'
        and lead_type in ('whatsapp_click', 'call_click', 'broadcast_lead')),
    'broadcast_leads_30d', (select count(*) from public.lead_events
      where created_at > now() - interval '30 days' and lead_type = 'broadcast_lead'),
    'missed_leads_30d', (select count(*) from public.missed_leads
      where created_at > now() - interval '30 days'),
    'active_subscriptions', (select count(*) from public.subscriptions where status = 'active'),
    'mrr_ngn', coalesce((
      select sum(case when billing_interval = 'annual' then amount / 12 else amount end)
      from public.subscriptions where status = 'active'
    ), 0),
    'claim_requests_pending', (select count(*) from public.claim_requests
      where coalesce(data->>'status', 'pending') = 'pending')
  );
$$;

revoke all on function public.consume_lead_credit(text, text, text, text) from public;
revoke all on function public.log_missed_lead(text, text, text, text) from public;
revoke all on function public.grant_plan(text, text, integer, text, text, numeric, text, text) from public;
revoke all on function public.downgrade_expired_plans() from public;
revoke all on function public.queue_renewal_reminders() from public;
revoke all on function public.reset_monthly_lead_credits() from public;
grant execute on function public.consume_lead_credit(text, text, text, text) to anon, authenticated;
grant execute on function public.log_missed_lead(text, text, text, text) to anon, authenticated;
grant execute on function public.platform_funnel_metrics() to anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['lead_events', 'missed_leads', 'subscriptions', 'payment_events'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t
    );
  end loop;
end;
$$;

grant insert on public.lead_events to anon, authenticated;

-- Daily automation. Supabase ships pg_cron; when it is missing (a plain
-- Postgres used for tests) the schedule is skipped instead of failing the paste.
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron unavailable, skipping schedules: %', sqlerrm;
  end;

  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('swiftfind-renewal-reminders', '15 4 * * *',
      'select public.queue_renewal_reminders()');
    perform cron.schedule('swiftfind-expire-plans', '45 4 * * *',
      'select public.downgrade_expired_plans()');
    perform cron.schedule('swiftfind-monthly-credits', '5 0 1 * *',
      'select public.reset_monthly_lead_credits()');
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- Escrow marketplace: orders, in-app chat, notifications, payouts.
-- Every row keeps the full document in `data jsonb` like the catalogue tables;
-- the generated columns are the hot filters the escrow Edge Function reads.
-- Nothing here is readable with the publishable key: the escrow function holds
-- the service role and filters by the verified Firebase uid, so contact
-- details can never leak before funds are held.
-- ---------------------------------------------------------------------------

create table if not exists public.orders (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  product_id text generated always as (coalesce(data->>'productId', '')) stored,
  buyer_uid text generated always as (coalesce(data->>'buyerUid', '')) stored,
  seller_uid text generated always as (coalesce(data->>'sellerUid', '')) stored,
  vendor_id text generated always as (coalesce(data->>'vendorId', '')) stored,
  chat_id text generated always as (coalesce(data->>'chatId', '')) stored,
  status text generated always as (coalesce(data->>'status', '')) stored,
  total_amount numeric generated always as (coalesce(nullif(data->>'total', '')::numeric, 0)) stored,
  fee_amount numeric generated always as (coalesce(nullif(data->>'fee', '')::numeric, 0)) stored,
  price_amount numeric generated always as (coalesce(nullif(data->>'price', '')::numeric, 0)) stored
);

create index if not exists orders_status_idx on public.orders (status, updated_at desc);
create index if not exists orders_buyer_idx on public.orders (buyer_uid, updated_at desc);
create index if not exists orders_seller_idx on public.orders (seller_uid, updated_at desc);
create index if not exists orders_chat_idx on public.orders (chat_id);

create table if not exists public.chats (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  product_id text generated always as (coalesce(data->>'productId', '')) stored,
  buyer_uid text generated always as (coalesce(data->>'buyerUid', '')) stored,
  seller_uid text generated always as (coalesce(data->>'sellerUid', '')) stored,
  vendor_id text generated always as (coalesce(data->>'vendorId', '')) stored,
  last_message_at timestamptz
);

create index if not exists chats_buyer_idx on public.chats (buyer_uid, updated_at desc);
create index if not exists chats_seller_idx on public.chats (seller_uid, updated_at desc);
create unique index if not exists chats_pair_product_idx on public.chats (product_id, buyer_uid, seller_uid);

create table if not exists public.chat_messages (
  id text primary key,
  chat_id text not null,
  sender_uid text not null default '',
  sender_role text not null default 'buyer',
  body text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists chat_messages_chat_idx on public.chat_messages (chat_id, created_at desc);

create table if not exists public.app_notifications (
  id text primary key,
  uid text not null,
  type text not null default 'system',
  title text not null default '',
  body text not null default '',
  link text not null default '',
  read boolean not null default false,
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create index if not exists app_notifications_uid_idx on public.app_notifications (uid, created_at desc);

create table if not exists public.vendor_payout_accounts (
  uid text primary key,
  bank_name text not null default '',
  account_number text not null default '',
  account_name text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.payout_requests (
  id text primary key,
  uid text not null,
  amount numeric not null default 0,
  status text not null default 'requested',
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create index if not exists payout_requests_uid_idx on public.payout_requests (uid, created_at desc);

alter table public.orders enable row level security;
alter table public.chats enable row level security;
alter table public.chat_messages enable row level security;
alter table public.app_notifications enable row level security;
alter table public.vendor_payout_accounts enable row level security;
alter table public.payout_requests enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['orders', 'chats', 'chat_messages', 'app_notifications',
                           'vendor_payout_accounts', 'payout_requests'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t
    );
  end loop;
end;
$$;

-- Visual proof photos are compressed in the browser and stored inside the
-- order document, so the buyer, the vendor and the admin render the same proof
-- without a signed URL or a public bucket. Only escrow_gateway() may write them,
-- and it caps each photo at 1.2 MB after compression.

-- ---------------------------------------------------------------------------
-- Product-to-listing linkage, inquiry attribution and claim outreach
-- (added 2027-01-02; still idempotent — re-paste the whole file to upgrade)
-- ---------------------------------------------------------------------------

-- Every product belongs to a listing in the directory. A row that names no shop
-- is an orphan: the marketplace join skips it, and this trigger refuses to
-- create one in the first place.
create or replace function public.products_require_business()
returns trigger
language plpgsql
as $$
begin
  if coalesce(new.data->>'business_id', '') = '' then
    raise exception 'A product must belong to a business listing: business_id is empty.';
  end if;
  return new;
end;
$$;

drop trigger if exists products_require_business on public.products;
create trigger products_require_business before insert on public.products
for each row execute function public.products_require_business();

-- Hot filters the shop shelves sort and bound on: "Items from ₦54,500" needs the
-- numeric price, and a sold-out row never appears in a card strip.
alter table public.products add column if not exists price_amount numeric
  generated always as (coalesce(nullif(data->>'price', '')::numeric, 0)) stored;
alter table public.products add column if not exists in_stock boolean
  generated always as (coalesce((nullif(data->>'in_stock', ''))::boolean, true)) stored;
create index if not exists products_business_status_idx on public.products (business_id, status);
create index if not exists products_business_price_idx on public.products (business_id, price_amount);

-- Outreach and one-click claim state. The token is minted once per shop by the
-- notify-listed-businesses function and is the only thing the claim link needs.
alter table public.businesses add column if not exists claim_token text
  generated always as (coalesce(data->>'claimToken', '')) stored;
alter table public.businesses add column if not exists claim_status text
  generated always as (coalesce(data->>'claimStatus', 'unclaimed')) stored;
alter table public.businesses add column if not exists notify_count integer
  generated always as (coalesce(nullif(data->>'notifyCount', '')::integer, 0)) stored;
alter table public.businesses add column if not exists last_notified_at timestamptz;
alter table public.businesses add column if not exists opted_out boolean
  generated always as (coalesce(nullif(data->>'optedOut', '')::boolean, false)) stored;
create index if not exists businesses_claim_token_idx on public.businesses (claim_token);
create index if not exists businesses_claim_status_idx on public.businesses (claim_status);
create index if not exists businesses_last_notified_idx on public.businesses (last_notified_at);

-- 0803 123 4567 -> 2348031234567, which is the form the WhatsApp Cloud API wants.
-- scripts/whatsapp-number.mjs mirrors this in JS; keep the two in step.
create or replace function public.normalize_ng_phone(p_number text)
returns text
language sql
immutable
as $$
  with digits as (
    select regexp_replace(coalesce(p_number, ''), '\D', '', 'g') as d
  )
  select case
    when d = '' then ''
    when d ~ '^0[789][01][0-9]{8}$' then '234' || substr(d, 2)
    when d ~ '^234[789][01][0-9]{9}$' then d
    when d ~ '^[789][01][0-9]{8}$' then '234' || d
    else d
  end
  from digits;
$$;

-- Inquiry attribution: one row per buyer action, carrying the whole chain so the
-- vendor's dashboard can tie a closed deal back to the listing and the product.
alter table public.buyer_inquiry_events add column if not exists listing_id text
  generated always as (coalesce(data->>'listingId', '')) stored;
alter table public.buyer_inquiry_events add column if not exists product_id text
  generated always as (coalesce(data->>'productId', '')) stored;
alter table public.buyer_inquiry_events add column if not exists buyer_id text
  generated always as (coalesce(data->>'buyerId', '')) stored;
alter table public.buyer_inquiry_events add column if not exists status text
  generated always as (coalesce(data->>'status', 'new')) stored;
create index if not exists buyer_inquiry_events_shop_idx on public.buyer_inquiry_events (business_id, created_at desc);
create index if not exists buyer_inquiry_events_product_idx on public.buyer_inquiry_events (product_id);
create index if not exists buyer_inquiry_events_status_idx on public.buyer_inquiry_events (status);

alter table public.buyer_inquiry_events enable row level security;
drop policy if exists buyer_inquiry_events_public_insert on public.buyer_inquiry_events;
create policy buyer_inquiry_events_public_insert on public.buyer_inquiry_events
for insert with check (
  business_id <> ''
  and status in ('new', 'replied', 'closed')
  and type in ('quote', 'escrow', 'chat', 'contact', 'product', 'profile_view')
);
grant insert on public.buyer_inquiry_events to anon, authenticated;

-- The "SwiftFind HQ Business Impact" scorecard. Views and leads are public
-- traffic, so they are counted behind a definer function rather than exposed as
-- readable rows.
create or replace function public.vendor_inquiry_totals(p_business_id text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'views',
      (select count(*) from public.lead_events
        where business_id = p_business_id and lead_type = 'profile_view')
      + (select count(*) from public.buyer_inquiry_events
          where business_id = p_business_id and type = 'profile_view'),
    'inquiries',
      (select count(*) from public.buyer_inquiry_events
        where business_id = p_business_id
          and type in ('quote', 'escrow', 'chat', 'contact', 'product')),
    'closed',
      (select count(*) from public.buyer_inquiry_events
        where business_id = p_business_id and status = 'closed')
  );
$$;
grant execute on function public.vendor_inquiry_totals(text) to anon, authenticated;

-- One-click claim: the token was delivered to the business's own WhatsApp number
-- or email, so opening it and signing in proves control of that number. Only the
-- ownership fields are written — the badge, the plan and the trust status stay
-- admin territory.
create or replace function public.claim_business_with_token(
  p_token text,
  p_uid text,
  p_email text default '',
  p_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.businesses;
  v_owner text;
begin
  if coalesce(p_token, '') = '' then
    return jsonb_build_object('claimed', false, 'reason', 'missing_token');
  end if;
  if coalesce(p_uid, '') = '' then
    return jsonb_build_object('claimed', false, 'reason', 'sign_in_required');
  end if;
  select * into v_row from public.businesses where claim_token = p_token limit 1;
  if v_row.id is null then
    return jsonb_build_object('claimed', false, 'reason', 'unknown_token');
  end if;
  v_owner := coalesce(v_row.data->>'ownerUid', '');
  if v_owner <> '' and v_owner <> p_uid then
    return jsonb_build_object('claimed', false, 'reason', 'already_claimed', 'businessId', v_row.id);
  end if;

  update public.businesses
     set data = v_row.data || jsonb_build_object(
       'ownerUid', p_uid,
       'ownerEmail', coalesce(nullif(p_email, ''), coalesce(v_row.data->>'ownerEmail', '')),
       'ownerName', coalesce(nullif(p_name, ''), coalesce(v_row.data->>'ownerName', '')),
       'claimed', true,
       'is_claimed', true,
       'claimStatus', 'claimed',
       'outreachStatus', 'claimed',
       'claimedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
     )
   where id = v_row.id;

  insert into public.claim_requests (id, data)
  values (
    substring(md5(v_row.id || ':' || p_uid), 1, 24),
    jsonb_build_object(
      'businessId', v_row.id,
      'claimantUid', p_uid,
      'claimantEmail', coalesce(p_email, ''),
      'confidence', 'claim_token',
      'status', 'pending',
      'claimType', 'free_verification',
      'createdAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    )
  )
  on conflict (id) do nothing;

  return jsonb_build_object(
    'claimed', true,
    'businessId', v_row.id,
    'name', coalesce(v_row.data->>'name', '')
  );
end;
$$;
grant execute on function public.claim_business_with_token(text, text, text, text) to anon, authenticated;

-- The admin outreach cards: Unclaimed / Invited / Claimed, counted in Postgres
-- so the panel never guesses from the loaded page.
create or replace function public.outreach_counts()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'unclaimed', (select count(*) from public.businesses
      where claim_status <> 'claimed' and coalesce(data->>'ownerUid', '') = ''),
    'invited', (select count(*) from public.businesses where claim_status = 'invited'),
    'claimed', (select count(*) from public.businesses
      where claim_status = 'claimed' or coalesce(data->>'ownerUid', '') <> ''),
    'optedOut', (select count(*) from public.businesses where opted_out)
  );
$$;
grant execute on function public.outreach_counts() to anon, authenticated;
