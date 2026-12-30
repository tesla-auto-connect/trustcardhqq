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
-- row and the cards fall back to a call action. This mirrors
-- numberSupportsWhatsApp() in owner.js so the generated column and the browser
-- never disagree.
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
      when value ~ '^0[0-9]{8,10}$' then '234' || substr(value, 2)
      when value ~ '^2340[0-9]{10}$' then '234' || substr(value, 5)
      else value
    end as value
    from digits
  )
  select case
    when value !~ '^[0-9]{8,15}$' then false
    when value like '234%' then value ~ '^234(70|80|81|90|91)[0-9]{8}$'
    else true
  end
  from normalised;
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
  -- its row and the cards fall back to "Call Business".
  has_whatsapp boolean generated always as (
    coalesce(
      lower(data->>'hasWhatsApp') = 'true',
      public.number_supports_whatsapp(data->>'whatsapp')
        or public.number_supports_whatsapp(data->>'phone')
    )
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
alter table public.businesses
  add column if not exists has_whatsapp boolean generated always as (
    coalesce(
      lower(data->>'hasWhatsApp') = 'true',
      public.number_supports_whatsapp(data->>'whatsapp')
        or public.number_supports_whatsapp(data->>'phone')
    )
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
