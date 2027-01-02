# SwiftFind HQ — repository notes

Static marketplace front end + Supabase Postgres for an Africa-wide verified
business directory with WhatsApp contact, free claims, seller KYC and a buyer
products feed. Firebase Auth remains the login provider; Firestore is legacy.

## Layout

- `index.html` — single-page UI (directory, auth, dashboard, products feed,
  Guide Manual tabs, free claim/verification modal, KYC). The homepage shell is
  a royal-indigo gradient header (`#1D4ED8` → `#1E3A8A`) holding the emerald
  brand pin, "What are you looking for?", one row of All-Nigeria picker + search,
  then `#directory-heading`, the `sf-filter-pills` row, the `#category-grid` of
  eight tiles and the single-column `#directory-grid`; a fixed five-tab bottom
  bar (`sf-bottom-nav`: Home, Saved, Sell, Messages, Profile) replaces the old
  top-bar links, and `body` carries `sf-has-bottom-nav` for the bottom padding.
- `owner.js` — ES module for all client behaviour: auth, directory rendering,
  dashboard, KYC UI, inventory, claims, products feed, admin verification. It
  imports the Firestore-shaped adapter in `supabase/db.js`, not the Firestore SDK.
- `services/` — the routing core `owner.js` imports. `routes.mjs` is the single
  route table (business/shop, product, country/state/city/category, marketplace,
  `/login`+`/register`, `/dashboard/<section>`, `/post-product`) and takes the
  live catalogue (cities, categories, states, countries) as an injected config.
  `router.mjs` is the one navigation controller (boot, popstate, link clicks,
  dashboard buttons, sign-in landing, logout all call it, so one decision, one
  history write and one render happen per navigation). A dispatch that resolves
  to the same path, status and session signature as the last render does not
  repaint and does not touch history, so a re-entrant listener or a late auth
  hydration can never shake the page; `dispatch({ force })` is the explicit
  opt-in to repaint anyway and `samePath` marks a click on the current route. `session.mjs` owns who is
  signed in and the "where does a finished sign-in land" intent. `events.mjs` /
  `log.mjs` are the shared bus and logger.
- `supabase/` — live database layer: `schema.sql` (tables, generated columns,
  indexes, RLS, atomic write RPC), `client.js` / `db.js` (browser adapter), and
  `functions/db/index.ts` (verified Edge Function for privileged reads/writes).
- `app.js` — legacy sheet renderer that no page loads; kept in step with the
  verified-shop logic in `owner.js`.
- `functions/` — optional Node domain logic for tests and future Blaze
  deployments. The live app does **not** deploy or call Cloud Functions.
- `firestore.rules` — legacy rules retained for rollback/reference only; the
  live app no longer reads or writes Firestore.
- `scripts/import-nigeria-businesses.js` — strict phone-only importer covering
  43 Nigerian commercial hubs (`AREAS`) via OpenStreetMap/Overpass, including
  the Anambra cluster (Onitsha, Nnewi, Awka) plus Nsukka, Umuahia, Abakaliki,
  Asaba, Ijebu-Ode, Akure, Osogbo, Ado-Ekiti, Calabar, Yenagoa, Ilorin,
  Makurdi, Lokoja and Minna. When `GOOGLE_PLACES_API_KEY` is set it also queries
  Google Places Text Search and Place Details. It enriches phone-less listings
  and creates deduplicated `osm-*` / `google-*` businesses; it never creates a
  listing without a valid Nigerian number, landline included, and records
  whether that number can receive WhatsApp. It writes through
  `scripts/lib/supabase-store.cjs`, so the script
  must keep `const { createStore } = require("./lib/supabase-store.cjs")` —
  without it `main()` dies at the first store call, which is exactly how the
  nightly cron broke (the suite now runs `main()` against a stubbed fetch).
  Tag families are `SHOP_TAGS`, `AMENITY_TAGS`, `TOURISM_TAGS` and
  `CRAFT_TAGS`; every `CATEGORY_BY_TAG` value must be a category in
  `owner.js` `CATEGORIES`, and the suite fails the build otherwise. `--areas
  Nnewi,Awka` narrows a run to the named hubs, which is how a single city is
  topped up without another 43-hub sweep.
- `.github/workflows/auto-import.yml` — the production 2:00 AM WAT daily import
  (`0 1 * * *` UTC) using the strict importer and optional Google Places. Its
  `workflow_dispatch` takes `max_per_area`, `areas` and `dry_run`; dispatch
  with `dry_run: true` to exercise all hubs through Overpass without writing,
  or with `areas` set to a comma-separated hub list for a targeted run. Every
  area costs one Overpass round trip plus `--delay-ms`, so 43 hubs take roughly
  five minutes against the 90-minute job timeout.
- `.github/workflows/import-nigeria-businesses.yml` — weekly/manual importer run
  using the same strict rules.

- **The session store is the only auth truth on `/post-product` and the
  inventory panel.** `renderPostProductPage()` paints "Checking your account…"
  until `session.isResolved()`, then decides from `session.user()`, and the
  `session.subscribe()` handler repaints it on every change — including the
  answer "nobody is signed in". A paint that guesses before the provider answers
  is what once put the sign-in card under a "Welcome Back" toast.
- **A signed-in account can always get a shop.** Sign-up runs
  `ensureDefaultShop({ auto: true })`; `/post-product` and the inventory lock
  both offer `createMyShopNow()`, which writes the default shop row with the
  owner-writable fields only (`ownerUid`, `name`, `category`, `slug`, … — never
  `claimed`/`trust_status`, which the `db` function rejects) and repaints both
  pages unlocked. The inventory panel is no longer static markup.
- **Products are never invented in the browser.** `services/aiCatalog.mjs` maps a
  shop's category to a niche, picks 4–6 real items with Nigerian price bands and
  a deterministic seed (the shop id), and `planCatalogBackfill()` returns what to
  remove and what to create. Prices stay inside the band, on a ₦500 step, slid by
  the city factor. The plan is idempotent, so the `catalog.generate` pipeline
  (sign-in) and the "Generate AI Products" button can both run it. Every row is
  written through `publishProductListing()` with `source: "ai_catalog"`.
- **Payouts are hands-free.** `supabase/payouts.sql` owns the transfer ledger
  (`payout_transfers`) and the money functions; they are service-role only.
  `confirmRelease` queues the payout, `escrow_auto_release()` closes the 72-hour
  inspection window (a dispute freezes the order), and the pg_cron jobs
  `swiftfind-auto-release` / `swiftfind-payout-sweep` keep the queue moving. The
  sweep authenticates with the random token in `public.payout_sweep_token`
  (service-role-only, read by both the cron job and the function) because pg_cron
  has no access to the service-role key; the publishable key only gets the
  request past the functions gateway. `payout_backfill()` queues released orders
  that predate the engine, so nothing waits for an admin. The vendor receives the product
  price; the 5% escrow fee stays in the platform balance because it is never
  transferred. `supabase/functions/paystack-payout` holds
  `PAYSTACK_SECRET_KEY`, resolves the account, creates the Paystack recipient and
  sends the transfer; the browser only asks it to act. `transfer.*` webhooks land
  in `payout_mark_transfer`, which is forward-only and idempotent.
- A bank account is not payable until Paystack has resolved it: the wallet's
  "Verify & save payout account" stores `recipient_code`, and
  `payout_queue_order` refuses to queue without one.

## The shop is the marketplace

- **Every product belongs to a listing.** `products.business_id` is required:
  `validateDraft()` in `services/marketplace.mjs` rejects a draft without it
  (`product_missing_business`), `public.products_require_business` (trigger in
  `schema.sql`) refuses an orphan insert, the Edge Function's `assertUserWrite`
  only lets a signed-in seller write products for a business they own
  ("You can only sell from your own business."), and every catalogue read in
  `escrow.sql` uses an inner `join public.businesses`. An orphan row is invisible
  everywhere, so never `left join` it back.
- **A card shows the shop's shelf.** `shopProductsCache` is keyed by business id
  and filled once per visible page by `loadShopProducts()` (via
  `fetchProductsForBusinesses`), `shopProductSummary()` returns the count, the
  "Items from ₦X" label, the "View Shop (N Items)" label and a cheapest-first
  strip of `SHOP_STRIP_SIZE` (3). The card reserves a `[data-card-products]`
  slot and `paintCardProductStrips()` fills it; the storefront renders the whole
  "Shop Products & Price List" from `loadProfileProducts()`. Both read the same
  cache, and both resolve the shop through `renderedDirectoryBusinesses` — the
  renderer's own `allBusinesses` is a closure local, so a module-scope reader
  that reaches for it throws.
- **The shelf must match the trade.** `resolveNiche()` in
  `services/aiCatalog.mjs` maps a category, name and tags onto a niche, and the
  rules are word-bounded and ordered narrow-to-broad: a loose `/car/` turned
  "Carpentry" into spare parts and a loose `/salon/` turned "Haulage" into a
  salon, and the provisions rule may not match the generic words
  `shop`/`store`. Niches: auto_parts, phones, solar, electronics, fashion,
  beauty, furniture, building, health, food, agro, property, hospitality,
  provisions, services, general. `functions/test/platform-upgrade.test.js`
  pins the category → niche table and fails if a template names a photo key that
  does not ship.
- **A buyer inquiry is a row, not a phone call.** `recordVendorInquiry()` builds
  the payload with `buildInquiryPayload()` (business, listing, product, buyer,
  kind) and writes it through `insertInquiryEvent()` straight to PostgREST, so a
  "Request Quote / Message Shop" tap never waits on a function deploy. The
  gateway rewrites a browser insert to `status: "new"` and only the shop may
  move it. `public.vendor_inquiry_totals(p_business_id)` feeds the dashboard's
  "SwiftFind HQ Business Impact" card (`loadBusinessImpact` +
  `businessImpactScorecard`) with views, inquiries and closed deals.
- **Photos are generated, never labelled.** `supabase/functions/generate-listing-image`
  (OpenAI, `OPENAI_API_KEY`, `verify_jwt = false` because the browser sends a
  Firebase token the function verifies) writes a real photograph of the item in
  the shop's own city into the public `listing-images` bucket and stores
  `data.aiImage` + `image_url`; `scripts/backfill-listing-images.mjs` runs the
  one-time pass over active shop-owned listings with no photo. There is no
  "Sample photo" chip anywhere: a shipped catalogue file is a stand-in the
  resolver still reports as `sample`, but no surface paints a label over it.
- **Claim outreach closes the loop.** `supabase/functions/notify-listed-businesses`
  (WhatsApp Cloud, Termii SMS or Resend email) messages one unclaimed shop at a
  time: `outreachDecision()` refuses a claimed shop, an opted-out shop, a shop
  with no usable number and a shop messaged in the last 7 days, and it mints a
  `claim_token`. The invite link is `https://swiftfindhq.com.ng/?claim=<token>`,
  the admin panel's "Run automated outreach" calls `action: "batch"` and its
  counts come from `fetchOutreachCounts()` (`public.outreach_counts()`), and the
  "1-Tap WhatsApp Fallback" button stays as the manual path when no provider
  secret exists.
- **A claim link claims the shop in one tap.** `/?claim=<token>` opens
  `#view-claim` (`maybeOpenClaimToken()` runs before the first router refresh,
  `showView()` refuses to paint another page while `pendingClaimToken` is set,
  and `setDirectoryHomeVisibility()` counts `claim` as an open view).
  `claimBusinessWithToken()` → `public.claim_business_with_token(...)` moves
  `ownerUid`, marks the token used and sets `claimStatus`, and it never touches a
  badge. `?claim=1` is still the older invite and opens the ordinary free claim
  form. Claiming stays free: no card, no fee, no payment.

## Commands

```bash
cd functions
npm install
npm test                 # node:test suite
node --check index.js    # syntax smoke
firebase deploy --only firestore:rules
firebase deploy --only hosting
node scripts/import-nigeria-businesses.js --dry-run
node scripts/import-nigeria-businesses.js --max-per-area=80
```

Supabase setup (one time):

```bash
# 1. Paste supabase/schema.sql into the Supabase SQL Editor.
# 2. Deploy the gateway (needs the Supabase CLI and a logged-in project):
supabase functions deploy db --project-ref smrympbavogsjzauzudq
# 3. Migrate the 1,443 static listings (service role key stays in the shell):
SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-to-supabase.js
# 4. Refresh the feed, sitemap and robots.txt from Supabase:
node scripts/build-sitemap.mjs
node scripts/build-legacy-redirects.mjs   # after a sitemap rebuild prunes routes
```

`supabase functions deploy` is optional for public reads: the directory,
products and reviews use PostgREST directly with the publishable key. Claims,
owner dashboard writes, KYC, admin actions and review aggregation need the `db`
function because they require a verified Firebase ID token and the service role.

Local UI: `python3 -m http.server 12001` in the repo root. The app expects the
Firebase web SDK config already embedded in `owner.js`.

## Invariants

- Supabase is the live database. `owner.js` must not import
  `firebase-firestore` or call `getFirestore()`. Public catalogue reads go
  straight to PostgREST; privileged reads and all writes go through the `db`
  Edge Function, which verifies the Firebase ID token.
- Plans and leads (added 2026-12-30, same paste-able `schema.sql`):
  `businesses` carries `plan_tier`, `subscription_expires_at`,
  `lead_credits_balance` (3 free broadcast leads a month) and
  `missed_leads_count`; `subscriptions`, `lead_events`, `missed_leads` and
  `payment_events` hold the billing and attribution rows. `consume_lead_credit()`
  spends a broadcast credit atomically, `log_missed_lead()` records a buyer the
  shop could not be alerted about (one row per shop per day, and only when the
  balance really is 0), `grant_plan()` turns a paid plan on and is idempotent on
  the payment reference, `downgrade_expired_plans()` drops the plan but keeps
  the free listing and Tier 1 badge, `queue_renewal_reminders()` queues the
  7/3/1-day WhatsApp reminders, `reset_monthly_lead_credits()` refills free
  shops, and `platform_funnel_metrics()` feeds the admin funnel. pg_cron runs
  the three jobs daily at 04:15, 04:45 and monthly on the 1st; a Postgres
  without pg_cron skips the schedules instead of failing the paste.
- `lead_events` is written straight to PostgREST (`insertLeadEvent()` in
  `supabase/db.js`), not through the Edge Function, so a buyer tap never depends
  on a function deploy. The insert policy only accepts the four known lead types
  and a non-empty `business_id`.
- The buyer router charges a credit **before** it queues the broadcast: a shop
  with no credits still shows in the buyer's results, it just gets no alert, and
  the miss is logged for the upsell. `submitBuyerRequest()` in `owner.js` is the
  only place that may call `consumeLeadCredit()`.
- `supabase/schema.sql` keeps each record's full document in `data jsonb` and
  exposes generated columns for the hot filters (`country`, `city`, `category`,
  `slug`, `is_top_verified`, `owner_uid`, `outreach_status`, ratings, phone).
  Add an index when you add a new hot filter.
- The publishable key is safe in `supabase/config.js`. The service-role key is
  server-only: `SUPABASE_SERVICE_ROLE_KEY` stays in the shell, GitHub Secrets or
  the Edge Function environment. Never put it in the repo or browser bundle.
- `supabase/functions/db/index.ts` authorises writes. Anonymous visitors may
  insert buyer requests, notifications, reports, reviews and engagement events,
  and may update only public counters/rating fields on a business. Owners may
  write an allowlisted profile field set, their own referral/priority fields,
  an expired badge downgrade, products tied to a business they own, KYC and
  claims. Badge, verification, claim, outreach and suspension fields stay
  admin-only. Admins (the Firebase email in `ADMIN_EMAIL`, default
  `swiftfindhq@gmail.com`) may write everything.
- `supabase/config.toml` sets `verify_jwt = false` for the `db` function because
  the browser sends the Supabase publishable key plus a Firebase ID token; the
  function verifies the Firebase token itself.
- Directory cards are white, use the shop photo when it is a real https image
  and fall back to the logo monogram — never a placeholder gradient. City
  routes match case-insensitively through `cityNameMatches()` and accept
  "Nnewi, Anambra" / "Nnewi North" for `/nnewi`.
- `data/listings.json` remains the zero-cost offline fallback. The directory
  fetches 24 rows per page from Supabase (`fetchBusinessPage`), falls back to the
  static feed on failure, and keeps `Load More` working offline. `owner.js`
  caches the feed, not the server page.
- `scripts/build-sitemap.mjs`, `scripts/import-nigeria-businesses.js` and
  `scripts/auto_import_osm_shops.mjs` use the Supabase REST API. Migration and
  import scripts require `SUPABASE_SERVICE_ROLE_KEY`; they never use
  `firebase-admin`.
- Firebase Auth stays. `setSupabaseAuthTokenProvider(() => currentUser.getIdToken())`
  feeds the Edge Function. Do not replace it with Supabase Auth without also
  migrating every account and the admin email check.
- Sign-in is a detour, not a destination. `openAuth(signup, intent)` records the
  page the visitor came from (`authReturnTarget`, or `rememberAuthReturn()` when a
  `/login` link is clicked) and `landAfterAuth()` replays it exactly once from
  `onAuthStateChanged`; `handleEmailAuth` must never navigate on its own, or two
  writers fight over the view and the screen shakes. Landings: `post-product` →
  `/post-product`, `dashboard` → `/dashboard`, `home` (the `/login` and
  `/register` gates) → `/`, otherwise the page the visitor left. Every landing
  hides `view-auth` and rewrites the URL with `replaceState`, so the address bar
  never names a page other than the one on screen. The listener lands once per
  uid (`lastLandedUid`), so a signed-in reload never redirects, and the bottom
  `Sell` tab and the `+ Post Product` CTA both open `/post-product` through
  `startPostProductFlow()`.
- The directory, claiming and Tier 1 verification are free and must stay free:
  no payment may ever gate a listing, a claim or the badge. Since 2026-12-30
  there is an optional paid plan on top (`plan_tier` = `free` / `top_verified` /
  `enterprise`) that buys priority placement, unlimited urgent broadcasts and a
  Tier 2 audit. That replaces the earlier "no price anywhere" rule: prices and
  plan copy now live in `PLAN_PRICING` and `renderOwnerPlanCard()` in
  `owner.js`. Never make a badge, a listing or a claim depend on a payment, and
  never let a client write `planTier` / `leadCreditsBalance` — the columns are
  service-role only and `businesses_sync_plan_state()` mirrors them into `data`.
- Paystack is live (2026-12-30). The publishable key, the inline SDK URL and the
  hosted subscription link live in `services/payments.mjs`; the secret key lives
  only in the `paystack-webhook` Edge Function environment
  (`supabase secrets set PAYSTACK_SECRET_KEY=...`). `startPlanUpgrade()` opens
  `PAYSTACK_SUBSCRIPTION_URL` (the hosted plan page) — never a card form inside
  the app — and the webhook writes the resulting plan status by customer email.
  Both the checkout and the plan CTA await `window.paymentProviderReady()` first,
  so no charge is taken while the webhook has no `PAYSTACK_SECRET_KEY`.
- An escrow order is created `AWAITING_PAYMENT` and only becomes
  `FUNDS_HELD_IN_ESCROW` through `public.escrow_mark_paid(...)`, which the
  `paystack-webhook` function calls after it verifies an HMAC-SHA512 signature or
  a Paystack `transaction/verify` response. The browser never writes the paid
  status, and `onClose` from the Paystack popup charges nothing. `mark_paid`
  refuses an amount that does not equal the order total and is idempotent, so a
  webhook retry cannot fund an order twice.
- Simulated escrow is a local-only aid: the radio appears only on a dev host with
  `?simulate=1` (or `swiftfind_simulated_payments=on`), and `createOrder` refuses
  `paymentProvider: "simulated"` unless the caller is an admin or the database
  setting `app.allow_simulated_payments` is `on`. Production never sets it.
- The checkout calls the `paystack-webhook` `{action:"status"}` preflight before
  it opens the popup, so a buyer is never charged while the server has no key to
  verify the charge with.
- The Verified badge is free and admin-approved. `adminGrantVerifiedBadge()` in
  `owner.js` writes the full badge set and is authorised by
  `adminFreeBadgeActivation()` / `isAdmin()` in `firestore.rules`. No payment
  reference is required or accepted.
- `approveClaimRequest()` claims the listing for the claimant and can grant the
  badge in one click. The admin update is limited by `firestore.rules`; the
  approval also sets `outreachStatus: "claimed"`.
- Claims are free: `claimType: "free_verification"`, name, role, WhatsApp,
  optional CAC document URL and message go to `claim_requests`. The browser is
  never the only gate; `validClaimRequestCreate()` checks the shape.
- WhatsApp is a capability, never an assumption. `scripts/whatsapp-number.mjs`
  holds the only mobile-prefix table; `public.mobile_number_rules`,
  `number_supports_whatsapp()` and `listing_has_whatsapp()` mirror it in
  `supabase/schema.sql`, and `functions/test/whatsapp-audit.test.js` fails if the
  JS and SQL tables drift. A number chats only when it is a mobile for its own
  country (landlines 01-/046-/030-, toll-free 0700/0800 and short codes never
  do) and nothing marked it dead; a foreign mobile chats only after its owner
  saved it (`hasWhatsApp: true`), because the importer only validates Nigerian
  mobiles. Everything else renders the royal blue `tel:` "Call Business" action.
- `listingContactActionHtml(business, "card" | "compact", { whatsappHref })` is
  the only contact CTA for the card, the detail sheet and the buyer-request
  router. It emits exactly one of Chat on WhatsApp / Call Business / "No contact
  number yet"; never add a second inline `wa.me` or `tel:` link to a surface.
- `has_whatsapp` is generated from `listing_has_whatsapp(data)`, so an explicit
  `data.hasWhatsApp: false` or a `data.whatsappStatus` of `not_working`,
  `inactive`, `unverified` or `reported_not_working` always wins, and a stale
  `hasWhatsApp: true` cannot force a chat button onto a landline. Changing the
  expression means dropping and re-adding the generated column, then recreating
  its index in the same paste.
- Dead numbers: admins flip a shop with `setShopWhatsAppWorking()` (writes
  `hasWhatsApp` + `whatsappStatus` through the `db` function). Buyers use
  "Report No WhatsApp" → `public.report_whatsapp_not_working(p_business_id,
  p_reporter)`, a SECURITY DEFINER RPC granted to `anon`; it records the reporter
  in `whatsapp_reports` and flips the listing on the second distinct report, for
  the owner, or for an admin. The reporter's own sheet flips at once through
  `syncDirectoryListing`; the cards follow the stored flag on their next read,
  because a card rendered in server mode shows the Supabase row, not the guess. `scripts/audit-whatsapp-flags.mjs` (daily workflow
  `audit-whatsapp.yml`) re-validates every row and rewrites `data.hasWhatsApp`.
- The trust ledger (status — Active Verified / Unverified · Proceed with
  Caution / Suspended · Do Not Pay — verified-since date and badge countdown) is
  shown on the shop profile page and in the detail sheet, never on a directory
  list row. A list card carries a mint `Verified` pill **only** when the shop has
  a live badge, and no badge at all otherwise; `Unverified` / `Unclaimed` never
  appear on a card.
- Ownership is free first. "Claim & Verify" (`startBusinessClaim`) → sign in →
  business form → `saveFreeClaimAndPreview()` runs `saveOwnerBusinessProfile()`
  with no checkout, then paints the finished 1080×1920 Trust Card preview
  (`#claim-trust-preview`, stamped "Pending Verification ⚠️" via
  `paintTrustCard(business, url, { pending: true })` and
  `drawPendingVerificationStamp`) with the vendor's WhatsApp/Instagram handles.
  Never put a payment wall before the free save/preview step.
- The badge is a free admin grant with a 30-day review window. `expireOwnTopVerifiedBadge`
  downgrades a lapsed badge on sign-in through `ownerBadgeExpiryDowngrade`,
  which only accepts an already-expired badge. Admins can grant or revoke at
  any time.
- Two verification paths back the badge, chosen in the dashboard selector
  (`name="verification-type"`): Option A `verification_type: "cac"` needs a CAC
  RC/BN/IT number that no other verified shop uses, a live shop photo or video
  and a +234 WhatsApp number; Option B `"informal"` needs the photo/video, a
  physical address (10+ chars in a known hub) and an Instagram/Facebook/website
  handle instead. `badgeVerificationProof()` in `firestore.rules` enforces both
  paths, so the browser is never the only gate. Trust Cards and public cards
  print **CAC Verified** or **Shop Verified** from `verification_type`.
  `cacVerified` is true only on the CAC path.
- While a badge is live the rules block changes to `name` and `cac`
  (`badgeIdentityLock()`); the dashboard form mirrors that with readonly inputs
  and `#badge-lock-note`. Admins are exempt.
- Admins verify any shop for free: `adminGrantVerifiedBadge()` (dashboard
  preview and control center) writes the badge fields with
  `verificationSource: "admin_grant"`, `verifiedGrantedBy` and a 30-day expiry.
  `adminFreeBadgeActivation()` in the rules covers the same badge-only key set.
- Product writes require a verified `seller_kyc/{uid}` and a business owned by
  the seller. Stock/renewal updates may only touch `in_stock` / `expires_at`.
- A number is a requirement. Every card offers exactly one action: a
  WhatsApp-capable number gets "Chat on WhatsApp" (`listingWhatsAppUrl()`), a
  landline-only shop gets "Call Business" via `listingTelUrl()`, and a row with
  no number at all is not a listing — there is no map/"Claim Shop" button, no
  `sf-card-cta--map`, and no phone-less row in `data/listings.json`. The gates
  live in `hasContactNumber()` (`scripts/build-sitemap.mjs`),
  `withContactNumber()` (`supabase/db.js`) and the `listingPhone()` filter on
  `directoryBusinesses` (`owner.js`); keep all three in step or a card renders
  without an action. The importer records `hasWhatsApp` / `whatsappNumber`, and
  `businesses.has_whatsapp` is a generated column that falls back to the number
  pattern, so old rows work too. Never send a landline to `wa.me`. The
  crowdsourced "Add Phone / WhatsApp" modal has been removed.
- A listing needs a name, a category, coordinates and a standard number in every
  hub — `buildCandidate()` returns `null` for a named POI with no phone, and
  `buildQuery()` never asks Overpass for unphoned POIs. `data.phone` is also a
  generated column, so `withContactNumber()` can filter it in Postgres. Values
  that are not claimable businesses stay out of the directory entirely:
  `NON_COMMERCIAL_VALUES` drops amenities such as `atm`, `school`, `townhall`,
  `bus_stop` and `tourism=museum`, and a `""` entry in `CATEGORY_BY_TAG`
  (government, NGO, association offices) marks a value the key fallback must not
  remap; `DEFAULT_CATEGORY_BY_KEY` has no `amenity`/`tourism` wildcard, so
  `amenity=veterinary` is dropped instead of becoming a restaurant.
  The importer only inserts, so `scripts/prune-map-only-listings.js` (workflow
  `prune-map-only.yml`, `--apply` to delete) drops every unclaimed row without a
  number; a claimed row survives so the owner can add a new one from the
  dashboard.
- The importer discovers Anambra's market cities by tag, not by a value
  allowlist. `Onitsha` (bbox `[6.06, 6.72, 6.20, 6.86]`) and `Nnewi`
  (`[5.92, 6.82, 6.08, 7.01]`) are `broad: true` so the bbox covers the whole
  market, but every hub runs the same phone-only pass: `buildQuery()` asks for
  `nwr["<key>"]["phone"|"contact:phone"|"mobile"|"contact:mobile"|"whatsapp"|
  "contact:whatsapp"]` on each key in `COMMERCIAL_TAG_KEYS` and never adds an
  unphoned pass, so one bbox cannot flood the list. `neighbourhoodForCoords()` resolves the narrowest matching district
  first, and an explicit `addr:suburb` / `addr:neighbourhood` tag wins over the
  bbox. `findExisting()` checks doc id, then OSM identity, then the rounded
  coordinate (`coordinateKey`, ~100 m), then `name|city`, so two branches of one
  bank both land while a shop re-mapped as a node and a way does not;
  `main()` keeps a per-run `seenCoords` set so two shops at one map point never
  both insert.
- The "Need something urgent?" router (`matchBuyerRequestVendors` +
  `rankBuyerRequestVendors` in `owner.js`) reads the city page and a full-text
  pass from Supabase, then ranks in tiers: Top Verified shops that answer the
  buyer's keyword, every other Top Verified shop in the city, WhatsApp shops
  that answer the keyword, and finally any WhatsApp shop in the city. The buyer
  always sees up to five shops with a pre-filled `Chat on WhatsApp` link
  (`Hi {Shop}, I found you on Swift Find HQ. I'm looking for: {need}`), rendered
  into `#buyer-request-matches` before the throttle is consulted — the 10-minute
  throttle only skips re-queueing vendor notifications, it never hides results.
- `edgeCall()` in `supabase/db.js` wraps the token provider in
  `Promise.resolve().then(...)` because `owner.js` hands back `""` when nobody is
  signed in; calling `.catch` on that string used to fail every anonymous write
  (buyer requests, reviews, reports, claims).
- A badge write is not finished until the buyer sees it. `adminGrantVerifiedBadge()`
  writes the full set the cards read (`isTopVerified`/`top_verified`, `verified`,
  `verifiedBadge`, `tier1Verified`, the `verifiedSince`/`verifiedUntil` trio,
  `verification_level`, `verification_type`, `cacVerified`,
  `trust_status: "verified"`), then calls `reloadDirectoryListing()` so the
  rendered card flips without a reload — the directory only subscribes to the
  first page ordered by `isTopVerified`, so a listing outside it would otherwise
  keep a stale cached copy. Revoke and expiry write `trust_status: "unverified"`.
- Every `localStorage` key is a `*_KEY` string const declared at the top of
  `owner.js` (before any function reads it). A missing declaration only surfaces
  when a user clicks — `CLAIM_REQUEST_KEY` shipped undefined once and "Claim This
  Business" failed with "Could not save claim details". The suite asserts each
  `*_KEY` is declared above its first reader and runs the claim path for
  `osm-way-496851833`.
- The directory cache is a first paint, not the truth. `data/listings.json` is a
  static public feed written by `scripts/build-sitemap.mjs` on every sitemap
  refresh and committed as a fallback. `owner.js` renders it first, merges
  Firestore records by slug, and skips the first-page query entirely when the
  browser cache is younger than `DIRECTORY_CACHE_TTL_MS` (15 min). A Firestore
  429/resource-exhausted response keeps the static/cached cards instead of
  clearing the grid. The first visit reads at most the 24-doc first page; the
  legacy `limit(24)` rescue query only runs when the static feed is unavailable. `cachedListingNeedsRefresh()` re-reads an entry from
  Firestore when it has no `trust_status` (pre-badge import), no `updatedAt`, or
  claims a badge from a cache older than `DIRECTORY_CACHE_MAX_AGE_MS` (15 min).
  `revalidateCachedListings()` is bounded to `DIRECTORY_REVALIDATE_LIMIT` (6)
  reads, patches with `{ render: false }` and renders once; each id is asked once
  per session. Its state consts must stay above the cache seed at module init or
  they are still in their TDZ. `window.reloadDirectoryListingById(id)` is the
  public "refresh this card" call (app.js uses it via `revalidateAppListings()`).
- Never query the whole `businesses` collection for a slug or claim lookup. The
  public directory uses `limit(DIRECTORY_PAGE_SIZE)` first-page and Load More
  queries; `/business/[slug]` resolves from the loaded cache/static feed first,
  then one `where("slug", "==", slug)` query. Cached `static:` ids are resolved
  to a real doc id by exact `name` (plus city) only when the owner clicks Claim.
- `swiftfindhq.com.ng` is served by **GitHub Pages** (CNAME), not Firebase
  Hosting, so the `?v=` query on `/owner.js?v=N` in `index.html` is the only
  cache-busting lever on the live domain — bump it in the same commit as any
  `owner.js` change, and keep the `modulepreload` link in step. The `firebase.json`
  `Cache-Control: no-cache` rules for `.js`/`.html` only affect the Firebase host
  (`swiftfind-cacc3.web.app`); Pages ignores that config.
- GitHub Pages has no rewrite rules, so `404.html` at the repo root is the SPA's
  only deep-link entry point: it bounces `pathname + search + hash` back as
  `/?route=<encoded>`, and `restoreSpaFallbackPath()` in `owner.js` rewrites the
  address bar with `history.replaceState` before `parseDirectoryRoute()` runs.
  Every unknown path is therefore a real 404 status with a working page, which is
  why every sitemap URL must also exist as a file (`<route>.html` or
  `<route>/index.html`); `functions/test/spa-routing.test.js` fails the build if
  one does not.
- `normalizeDirectoryPath()` runs right after `restoreSpaFallbackPath()` and
  settles a deep link on its canonical path: `/shop/<slug>` (the pre-2025 profile
  URL, no file on disk) becomes `/business/<slug>`, and a typed `/Nnewi` becomes
  `/nnewi`. `parseDirectoryRoute()` lowercases segments and treats `shop` as an
  alias of `business`, so both spellings open the same profile.
- The share and support buttons in `index.html` carry no `href` until `owner.js`
  sets one (`share-live-shop`, `support-modal-whatsapp`, `support-modal-email`);
  a bare `href="#"` would jump to the top of the page on click.
- `sw.js` is network-first for the shell: any navigation and every
  `NETWORK_FIRST_EXTENSIONS` request (`.js`, `.mjs`, `.css`, `.html`, `.json`,
  `.webmanifest`) goes to the network first and only falls back to the cache
  (navigation → `/index.html`). Images and fonts stay stale-while-revalidate.
  The worker calls `self.skipWaiting()` and `self.clients.claim()`, deletes every
  cache whose name is not `CACHE_NAME`, and `owner.js` reloads once on
  `controllerchange` only when the page was already under a controller. A deploy
  therefore never needs a manual cache clear; if an old worker is still serving a
  stale page, the page itself must be reachable to fetch the new worker.
- The boot dispatch is parked, not painted. `sfRouter.start()` runs while
  `owner.js` is still being evaluated, so `window.showView`, `window.openAuth` and
  `window.applyDashboardSection` do not exist yet: `renderRouteForState()` returns
  until `shellReady`, and `refreshRouterWhenShellIsReady()` sets that flag and
  refreshes with `force: true`, because that refresh is the first paint of the page
  and not a repaint of the screen already on display. Without the park, a `/login`
  or `/register` deep link left the homepage painted under a `/login` address bar —
  the router deduped the shell-ready pass away — and the tab title disagreed with
  the page.
- `#swift-top-ticker` ships in `index.html` as the first element of `<body>`.
  `injectTopSafetyTicker()` stays only as the fallback for a shell that does not
  carry it; on `index.html` it must be a no-op, because inserting the banner after
  the first paint pushes the whole header down, which is the layout shake on every
  load.
- `support@swiftfindhq.com.ng` is the only public contact address (footer, support
  modal, policy modals, JSON-LD `Organization`). The `<title>` and the
  `meta[name="description"]` in `index.html` carry the "SwiftFind HQ" wordmark and
  that address; `PLATFORM_TITLE` in `owner.js` keeps the runtime title in step.
- Deep links resolve before they are declared dead. `resolveListingBusiness(idOrSlug)`
  checks `findDirectoryBusiness()`, then `getDoc(businesses/<id>)`, then one
  `where("slug", "==", slug)` query, and caches the hit in `feedBusinessCache`.
  `startDirectorySync` and `handleListingChannel` both use it, so a shared
  `/business/<slug>` link or a `?biz=<id>` link works for a shop outside the first
  page. A genuinely missing shop calls `cleanStaleListingUrl()`, which strips the
  listing keys with `history.replaceState` and re-renders the directory — it never
  raises an error toast.
- Pages' CDN answers a plain `/sw.js` or `/supabase/db.js` from its own cache for
  up to four hours, so a code change under the same URL can stay invisible long
  after the deploy. Ship the database layer under a versioned URL
  (`import ... from "/supabase/db.js?v=N"` in `owner.js`, and the same `?v=` on
  `/services/aiCatalog.mjs` and `/services/marketplace.mjs`, whose behaviour a
  bump of `owner.js` alone would not refresh) and register the worker
  as `/sw.js?v=${SW_ASSET_VERSION}`; `sw.js` derives `CACHE_NAME` from that
  version, so one bump in `owner.js` replaces the worker, its precache entry and
  `index.html`'s `owner.js?v=N` together. `functions/test/directory-search.test.js`
  asserts the import and the precache list name the same `db.js` URL.
- The marketplace shell is search-first. `index.html` opens with
  `<header class="sf-app-header">` (deep navy `#0A1128`, emerald `#059669`):
  brand, `#nav-actions` (Guide · My Dashboard · `+ List Business`), then a white
  `sf-search-shell` holding `#search-input` and the `#filter-location` picker,
  then the `Shops Directory` / `Products Feed` pills. The picker stacks under the
  input below `sm`; on desktop the emerald `Search` button submits
  `handleDirectorySearchSubmit()`.
- There is no promo box between the tabs and the directory heading. The home view
  is `bg-[#F4F6F8]`, the tabs sit in the header, and `<h1 id="directory-heading">`
  ("Businesses &amp; Services") is the first thing in the content column, followed
  by `#category-strip` and then `#directory-grid`. `functions/test/trust-upgrade.test.js`
  asserts that order and that `#buyer-hero` stays gone.
- The directory is a single-column white list on phones and 3-up/4-up from 768px
  and 1280px. `.shops-grid` owns the columns; the card template in `owner.js`
  keeps `grid.innerHTML = visibleBusinesses.map(b => {` because every card test
  slices from that line. A card is `p-[18px]` white, border `#E2E8F0`: 18px bold
  name (`#0F172A`), 14px `category • city` (`#64748B`), optional verified pill
  top-right, two-line description (`#334155`), a `#F59E0B` rating line only when
  `reviewCount > 0`, and one 44px `.sf-card-cta` pinned with `mt-auto pt-3`.
  There is no initials emblem, no cover photo and no link row on the card.
- Card CTAs are uniform direct contact: emerald `.sf-card-cta--whatsapp`
  "Chat on WhatsApp" (`#059669`) when `listingWhatsAppUrl()` resolves, royal-blue
  `.sf-card-cta--call` "Call Business" (`#1D4ED8`) when only `listingTelUrl()`
  does. There is no third branch: a row with no number is filtered out before it
  can render, so a card never shows a dead button.
- The whole card body is one `<button class="sf-card-open" data-shop-detail>` that
  opens `#shop-detail-modal` through `openShopDetailModal(id)`. The sheet resolves
  the row with `resolveListingBusiness()`, shows the storefront photo, the trust
  ledger, address/hours, the same contact CTA and the secondary links (Details,
  Reviews, read/write a review, Support, Report, "Claim this listing · Free").
  Secondary links must stay in the sheet — the list row keeps one action.
- The hero header is a deep-navy block (`linear-gradient(135deg, #0F1E36,
  #0B172A)`) with the emerald pin (`#109B5A`) and an outlined dark-slate
  `My Dashboard` pill. Emerald `#109B5A` marks the active filter pill and every
  WhatsApp action; `Call Business` stays royal blue `#2855A1`. There is no
  `+ List Business` button in the top bar — listing lives in the Sell tab.
- `#filter-location` is built by `populateLocationOptions()` from the loaded
  catalogue (countries, then cities) and always offers `All Locations`. It writes
  through the hidden `#filter-country` / `#filter-hub` selects so the existing
  route logic, not a second filter path, drives the query. `directoryLocationRows`
  mirrors the current server page and is declared next to `firebaseBusinesses`
  because the picker is populated during init, before the paging block declares
  `serverDirectoryRows` (referencing that `let` there is a TDZ error).
- `populateLocationOptions()` rebuilds the picker and resets it to `All
  Locations`, so it calls `syncLocationFilterFromRoute()` last; a deep link such
  as `/?route=/onitsha` selects its city (adding the option when the loaded page
  did not list it) instead of silently falling back. `handleBottomNav("home")`
  and `("saved")` go through `resetDirectoryToHomeRoute()`, which replaces the
  route with `/`, re-parses it and re-reads the first Supabase page — clearing
  the filters alone leaves the previous city's rows under a national heading.
- The category strip (`#category-strip`, chips styled by `.sf-category-chip` /
  `.sf-category-badge`) is a curated shelf list, not the stored categories.
  `CATEGORY_STRIP` in `owner.js` maps each chip to real `CATEGORIES` values,
  `categoryGroupFor()` resolves the selected chip and `matchesCategorySelection()`
  is the client predicate. A shelf filters Supabase with
  `fetchBusinessPage({ categories })` (`category IN (...)`), and the route is
  `/category/group-<id>` so a shelf is shareable. Chips write to the hidden
  `#filter-category` select, so `ensureCategoryFilterOption()` must add the
  `group:` option first — a `<select>` silently resets to `""` for a value with no
  option, which made every chip a no-op.
- One brand mark serves the header, the sign-in card and the footer:
  `<symbol id="brand-pin-check">` in the `index.html` sprite draws an emerald pin
  (`fill="currentColor"`) with a `#FBBF24` check, used through
  `<use href="#brand-pin-check">`. `.sf-brand-mark` is the 32px header tile and
  the wordmark is "Swift Find HQ". Below ~380px the header row wraps so the
  `My Dashboard` and `+ List Business` pills never overflow: at 360px the brand
  keeps line one and `#nav-actions` right-aligns on line two.
- `#view-auth` is a floating white card (`.sf-auth-card`) centred in a
  `min-h-[62vh]` wrapper, the same pin logo on top, `#auth-title` reading
  "Sign in to Swift Find HQ" and bold Terms of Service / Privacy Policy links
  that open the legal modals. `isSignupMode` starts `false` so the card opens in
  sign-in mode; `+ List Business` calls `openAuth(true)` for the sign-up copy.
  Email and password stay the only providers.
- The footer (`<footer class="sf-footer">`, `#0F172A`) holds the brand line, an
  `#footer-explore-toggle` (`aria-expanded`/`aria-controls`) that reveals the
  city and category navs in `#footer-explore-panel`, a two-column grid of
  `.sf-footer-link`s (font-weight 700 on white) and `#footer-country-flags`.
  Flags are painted with CSS gradients from `FOOTER_FLAG_ART` + `flagGradient()`
  and never emoji: Windows and headless Linux render regional-indicator pairs as
  empty boxes. `renderFooterCountryFlags()` runs during init and reads
  `FOOTER_FLAG_PRIORITY` / `FOOTER_FLAG_ART`, so both consts are declared at the
  top of `owner.js` beside `directoryLocationRows` — leaving them in the footer
  block puts them in their TDZ and kills the whole init (no nav buttons, no
  flags). `filterDirectoryByCountry()` writes `#filter-country`, clears state and
  hub, then calls `handleDirectoryFilterChange()`, so a flag tap is the same
  route as the location picker (`/country/<slug>`), and
  `syncFooterCountryFlags()` marks the active badge with `aria-pressed`.
- Routing boots twice on purpose: `sfRouter.start({ render: renderResolvedRoute })`
  runs at module load and `refreshRouterWhenShellIsReady()` repeats the pass from
  `DOMContentLoaded` (or immediately when the module loads late). The first pass
  happens before `window.showView`, `window.applyDashboardSection` and
  `window.openAuth` are assigned lower in `owner.js`, so every window call inside
  a renderer is optional (`window.showView?.(...)`). A hard call there throws
  during module evaluation and kills the rest of the file — the directory never
  renders and `/dashboard/<section>` silently falls back to the homepage.
  `DASHBOARD_SECTIONS` / `DASHBOARD_SECTION_TITLES` are read by that first pass,
  so they are declared above the boot call. `spa-routing.test.js` asserts both.
- A guard never decides before the auth provider answers. Until
  `session.isResolved()`, a protected route renders `ROUTE_STATUS.PENDING`
  (`#sf-session-pending`, no page swap) and the router re-dispatches on
  `session.waitUntilResolved()` only when the provider has not answered inside
  `timeoutMs`. A render that comes back to the same path too often inside
  `loopWindowMs` is treated as a redirect cycle and replaced with `/`. Every
  render gets a generation token; `router.isCurrent(gen)` drops a stale async
  paint. Do not paint a page from `onAuthStateChanged` — it records the session
  and asks `sfRouter.landAfterSignIn()` / `sfRouter.refresh()` to do the rest.
- `updateDirectoryMetadata()` only retitles the tab for a directory route
  (`sfRouter.current()?.kind === "directory"`), so a late listing refresh cannot
  rename the dashboard, the sign-in gate or a marketplace page.
- The unscoped homepage feed is a pan-African mix, not an alphabetical one.
  `fetchBusinessPage()` with no search, country, state, city or category delegates
  to `fetchMixedBusinessPage()`, which counts Nigeria and `country != Nigeria`,
  then walks `homeMixBlocks()` — five Nigerian shops, one shop from the rest of
  Africa, repeating, Nigeria ordered `is_top_verified` then `claimed` then `name`.
  With 259 Nigerian rows the first ~311 cards are 259 Nigerian plus ~52
  pan-African, then the remaining countries continue. `homeMixPage()` maps any
  offset into the two PostgREST ranges, so `Load More` stays contiguous and
  duplicate-free. Any country/city/state/category/search filter skips the mix and
  keeps the exact `.eq()` path, so `/country/ghana` still returns all 192 Ghana
  rows.
- The Directory & Conversion Overview card reads exact database totals, never the
  loaded page. `fetchPlatformTotals()` in `supabase/db.js` issues
  `select("id", { count: "exact", head: true })` head counts (total, claimed via
  `owner_uid.neq.""` OR `claimed`, verified via either verified flag, and
  `outreach_status = 'uncontacted'`), so Total Listings shows all 1,443 rows while
  the admin list itself only loads 300. `loadAdminPlatformTotals()` caches them for
  `ADMIN_TOTALS_TTL_MS` (60s) and `renderAdminOverview()` falls back to the loaded
  slice only until the first response lands.
- The claim-invite queue (`#outreach-search` + the panel's own filters) also
  follows the header: `handleDirectorySearchInput()` mirrors the top search box
  into `setAdminOutreachSearch()` after its 300ms debounce, and
  `mirrorLocationIntoOutreachQueue()` maps the `#filter-location` picker onto
  `setAdminOutreachFilter("country"|"city")` for a signed-in admin. Country stays
  the server-side window (`limit(adminOutreachFetchLimit)` grows by
  `OUTREACH_FETCH_SIZE`), while state, city, category and search narrow the rows
  already fetched, so the footer counts `filteredRows.length` when a narrowing
  filter is active and `adminOutreachTotal` when it is not.
- Buyer lead totals cannot be head counts: `buyer_requests` has no public read
  policy, so `public.platform_buyer_totals()` (security definer in `schema.sql`)
  returns only `total_requests` and the `matchedVendors` sum, granted to `anon`.
  Re-apply `schema.sql` (or that function) when provisioning a new project;
  `fetchBuyerTotals()` degrades to the loaded slice if the RPC is missing.
- Directory cards are clean white panels (`rounded-xl border border-[#E2E8F0] bg-white
  p-4 sm:p-5`): optional `aspect-[16/10]` storefront photo, `renderBusinessEmblem`
  + 18px bold `#0F172A` name, `category • city` subtitle, a mint
  `#DCFCE7`/`#15803D` "Verified" pill only while a badge is live, the 2-line
  summary, and a gold `#F59E0B` rating row that only exists once a review does —
  never a "No reviews yet" placeholder. Unverified and suspended shops carry no
  second status chip: `renderTrustLedger(b, { compact: true })` is the single
  status statement, and the full ledger, address, hours, shop links, verification
  breakdown and products stay on the profile card, which spans the grid
  (`col-span-2 md:col-span-3 xl:col-span-4`). The grid is 2-up on phones, 3-up at
  `md`, 4-up at `xl`. The one action is a full-width 8px-radius button: green
  `#109B5A` "Chat on WhatsApp" with `data-listing-channel="whatsapp"`, blue
  `#2855A1` "Call Business" for landline-only shops, both keeping
  `data-engagement-type` for tracking.
- The admin claim-invite queue is scoped, searchable and counted, not a
  first-N slice: `adminOutreachFilters.country` defaults to `"Nigeria"` and is sent
  server-side (`where("country", "==", …)`), `countBusinesses({ statuses, country })`
  in `supabase/db.js` supplies the exact total for
  `Showing 25 of N unclaimed shops`, `OUTREACH_PAGE_SIZE` (25) rows render per page
  and `loadMoreAdminOutreach()` grows `adminOutreachFetchLimit` by
  `OUTREACH_FETCH_SIZE` and re-reads the window (never appends, so equal
  `created_at` timestamps cannot duplicate). `outreachPhone()` returns
  `listingWhatsAppNumber()`, so a landline-only shop gets a `tel:` "Call to Claim"
  instead of a wa.me invite.
- `businesses.search_vector` is built with `to_tsvector('simple', ...)`, so
  PostgREST has to parse the query with the same config:
  `textSearch("search_vector", q, { type: "wfts", config: "simple" })`. Passing a
  config that does not exist (for example `type: "websearch"`) fails with 42704
  and the directory silently renders its empty state for every search.
- `scripts/build-legacy-redirects.mjs` writes one flat stub per pruned route
  (`lagos/pharmacy-patent-medicine.html`) plus a bounce `index.html` in every
  directory it touches. Without that entry point Pages answers `/lagos` with a
  301 to `/lagos/` and then a 404, because the directory holds only stub files.
  The bounce hands the route to the SPA as `/?route=/lagos`, which
  `restoreSpaFallbackPath()` turns back into a path.
- Directory listings are cached in `localStorage` as JSON, so a Firestore
  Timestamp comes back as `{ seconds, nanoseconds }`. `ledgerMillis()` in
  `owner.js` and `app.js` understands that shape; anything that compares
  `verifiedUntil` directly will read a live badge as expired.
- `renderBusinessEmblem()` in `owner.js` is the only avatar renderer: cards pass
  `{ size: "md" }` and the `/business/<slug>` profile passes `"lg"`. Without a
  logo it stacks a white sprite icon (`#emblem-*` in `index.html`) over the
  business initials on a gradient from `EMBLEM_TONES`; the tone is
  `hash(category) + hash(name)`, so a shop keeps its colour and neighbours
  differ. Every entry in `CATEGORIES` needs an icon in `CATEGORY_EMBLEM_ICONS`
  and loose imported labels fall back through `EMBLEM_ICON_RULES`;
  `functions/test/business-emblem.test.js` fails when a category has no sprite
  symbol or a palette colour drops below 4.5:1 against white.
- A business logo lives in the `logo` field, which the gateway already allows
  owners to write (`OWNER_PROFILE_FIELDS`). Owners upload a square 256px WebP
  data URL or paste an https link in My Dashboard; `businessLogoSrc()` renders
  only `https://` links and raster `data:image/...` payloads, so `javascript:`,
  plain `http:` and SVG data URLs never reach an `img src`. No Supabase Storage
  bucket is involved, so publishing a logo never needs a function redeploy.
- The gold badge, amber ring and claim button on a directory card share one
  `cardVerified` flag, and `app.js` uses `appVerifiedLevel()`/`appTrustState()`
  mirroring `businessVerificationLevel()`, so no verified shop can render
  "Unverified · Proceed with Caution" or "Claim This Business".
- Business counters (`lead_clicks`, `trust_status`, `kyc_status`,
  `is_google_verified`) are otherwise trusted/admin-owned. The rules permit +1
  lead increments and first-time phone fills only.
- Seller probation lasts until 3 completed sales; 3 unique reports in 7 days
  auto-suspends the shop and flags its products.
- Secrets live in `.env` / `.env.local` / `functions/.env` (gitignored). Only
  `.env.example` files are committed.
- The Products Feed leads with an emerald `+ Post Product` button
  (`#post-product-cta`, `startPostProductFlow()` in `owner.js`). Guests are sent
  to sign-in, signed-in sellers without a claimed shop land on
  `#inventory-lock` in the dashboard, and unlocked sellers land on
  `#inventory-panel` with `#product-title` focused. Posting still goes through
  `postProduct()`, so the KYC/claim gate in the Edge Function remains the real
  check.
- `scripts/build-legacy-redirects.mjs` retires a route from
  `data/legacy-redirects.json` once `.seo-pages.json` shows it live again, so a
  pruned slug that regains listings (or a city that gains landing pages) cannot
  sit in both the sitemap and the stub manifest. The sitemap workflow runs it
  right after `build-sitemap.mjs` for that reason.
- `scripts/build-sitemap.mjs` reads the publishable key, so it can be re-run any
  time to prove the committed `sitemap.xml` / `data/listings.json` match live
  Supabase: a clean run must leave both files byte-identical except
  `generatedAt`. Anything else means the deployed artifacts are stale.
- `scripts/migrate-to-supabase.js` upserts with `resolution=merge-duplicates`, so
  re-running it against a `data/listings.json` that was already generated from
  Supabase replaces each `data` document with the public feed — which drops
  `outreachStatus` and `createdAt`, resetting `outreach_status` to `uncontacted`
  and rewriting `created_at`. It is a one-time bootstrap: check
  `select count(*) from public.businesses` before running it again.
- DDL and verification go over the pooler with `SUPABASE_DB_PASSWORD`
  (psycopg2/psql at `aws-0-eu-west-1.pooler.supabase.com:5432`, user
  `postgres.<project-ref>`). The `sb_secret_…` key kept in a local `.env` is not
  registered with the project and every PostgREST call with it returns 401
  `Unregistered API key`; privileged writes must come from the GitHub Actions
  secret or the Edge Function environment.
- `supabase/schema.sql` is fully idempotent (`create table/index if not exists`,
  `create or replace function`, `drop policy if exists` before each
  `create policy`), so re-running it on the live database is the supported way to
  confirm all 17 tables, 28 policies, generated columns and the `apply_db_ops` /
  `platform_buyer_totals` RPCs are present.
- `+ Post Product` opens the dedicated `/post-product` page (`#view-post-product`),
  never the dashboard inventory form. `goToPostProduct()` is one router call,
  `services/routes.mjs` sets `postProduct` before the city fallback can swallow
  the segment, and a sign-in started there returns to the page. The router
  settles the page's visibility before `setDirectoryHomeVisibility()` runs, so
  Back cannot leave the form on screen under `/`.
- One create path for product listings: the dashboard form and the
  `/post-product` page both call `publishProductListing()`. An item stores its
  own `location` and `contact_whatsapp`, and the feed card prefers
  `contact_whatsapp` over the shop number, so a branch post still reaches the
  right WhatsApp.
- The vendor share kit (`copyWhatsAppTrustPitch`, `downloadVerifiedStatusCard`,
  `downloadBusinessTrustCard`) builds the WhatsApp bio and the 1080×1920 Trust
  Card in-browser with canvas + `/vendor/qrcode.js`; `businessVerificationUrl`
  produces `https://swiftfindhq.com.ng/business/<slug>?id=<id>` and only adds
  `&ref=` when it names a different referrer, never the shop's own id.
- Trust Card geometry lives in `TRUST_CARD_*` constants in `owner.js`. The
  pending stamp is a tilted banner, so its rotated footprint must stay between
  `TRUST_CARD_PILL_BOTTOM_Y` (824) and the first ledger row
  (`TRUST_CARD_PENDING_LEDGER_START_Y` minus the font ascent); `functions/test`
  asserts that, because a steeper tilt silently collides with the Status and
  Verified since lines.
- Routes dropped from `sitemap.xml` (no live listings) are not left as 404s on
  GitHub Pages. `data/legacy-redirects.json` lists them, and
  `scripts/build-legacy-redirects.mjs` writes a static stub with a canonical link
  plus a meta refresh to the matching city page, a renamed listing, or `/`.
  Stubs stay out of `sitemap.xml` and out of `.seo-pages.json`, so a later
  sitemap rebuild neither lists them nor deletes them; a route that regains
  listings wins over its stub.
- Listing cards (`grid.innerHTML` in `owner.js`) share one markup contract:
  initials avatar, name, verified pill from `verificationTypeBadgeLabel()`,
  category pill, pinned city with a 2-line clamped address/summary, and a footer
  with WhatsApp, `tel:` Call, View Details and the free Claim link. The card
  classes are `.sf-listing-card` (equal height, hover lift) and `.sf-card-action`
  (44px tap target) in `index.html`; icons come from the inline `#icon-*` SVG
  sprite there, never an icon font. `functions/test/listing-cards.test.js` pins
  the structure and still requires the `cardVerified` claim condition.
- Referral milestones request free priority admin verification. They never grant
  the badge and never create a paid placement.
- The Sell form leads with a free "Paste product link" importer. The parser lives
  in `scripts/product-import.mjs` (no fetch, no DOM) so `functions/test` exercises
  the same code the browser runs. It reads `og:`/`twitter:`/JSON-LD meta through
  the direct URL and then the keyless AllOrigins mirrors, resolves a relative
  image against the page, and scrubs links, emails and phone numbers out of the
  imported copy because `scanProductListing()` rejects a listing that carries
  them. The imported photo is a remote URL kept in `importedProductImage` and
  saved in `image_urls`; it is cleared on reset or when the seller picks a file.
  There is no paid scraper and no API key, and a site that blocks the preview
  gets a message, not a crash.
- `.github/workflows/auto-products.yml` syncs one optional public RSS/JSON vendor
  feed (`VENDOR_FEED_URL`, `VENDOR_FEED_BUSINESS_ID`) through
  `scripts/import-vendor-feed.mjs`, which upserts `public.products` over the
  REST API with the service role. It exits early when either secret is unset, so
  the daily schedule stays green on a fork and costs nothing.
- Product pages are a real crawlable surface: `buildProductSeoPages()` in
  `functions/sitemap.js` publishes `/product/<city>/<title-slug>-<id tail>` for
  active, in-stock, unexpired products whose seller is not suspended, and
  `scripts/build-sitemap.mjs` writes the static page, the Product/Offer JSON-LD
  and the sitemap entry. `owner.js` recomputes the same slug in
  `productPageSlug()` and opens `/product/...` in the live feed
  (`openProductRoute`), so the static page and the SPA never disagree.
- The feed and the directory share one shell: any directory renderer that
  re-shows `#view-home` must go through `setDirectoryHomeVisibility()`, because
  a late directory refresh used to yank a buyer out of an open products feed or
  a `/product/...` deep link. `feedProducts` is declared with the route state at
  the top of `owner.js` for the same reason — `updateDirectoryMetadata()` reads
  it while the route is parsed, before Module 7 is evaluated (TDZ).
- A city filter with no stock is not a dead end: `nearbyProductFallback()` widens
  from the city to the state to the country and `renderProductsFeed` prints
  `nearbyProductNote()` above the grid. The exact-city view never says "nearby".
- The admin directory heading prints the live platform total (`renderDirectoryCount`
  / `paintKnownDirectoryTotal`, cached in `swiftfind_platform_totals_v1`), so the
  number beside "Businesses & Services" matches the 1,500+ shops the directory
  actually holds instead of the loaded page slice.
- Bulk CSV seeding lives in the Admin Control Center (`#admin-seed-panel`,
  `handleSeedCsvFile` / `importSeedCsv` in `owner.js`). Rows become ordinary
  free probation listings (`source: "admin_csv"`, deterministic
  `seed-<phone>` id, no owner, no badge, no price), phones are de-duplicated
  against the whole table before any write, and the admin gets one
  `?claim=1` "Claim Your Shop" invitation per shop. It never adds a payment,
  a fee or a paid placement.

## Escrow marketplace

- `marketplace.js` is a second ES module: it renders the marketplace pages
  (`/listings`, `/product/<id>`, `/vendor/<uid>`, `/checkout/<id>`,
  `/order/<id>`, `/messages`, `/messages/<chatId>`, `/notifications`,
  `/admin`) into `#view-<page>` sections of `index.html`. `owner.js` parses the
  marketplace routes first (`parseMarketplaceRoute`) and calls
  `window.renderMarketplaceRoute(route)`; anything it does not recognise falls
  through to the directory rules.
- Every buyer/vendor escrow write goes through one Postgres function,
  `public.escrow_gateway(p_action, p_token, p_payload)` in `supabase/escrow.sql`.
  It verifies the Firebase ID token itself (`supabase/functions/db`'s verifier
  logic), decides money and roles on the server and is the only `execute`
  grant to `anon`/`authenticated`. The one exception is money arriving:
  `escrow_mark_paid` and `escrow_apply_subscription_event` are `service_role`
  only and are called by `supabase/functions/paystack-webhook`, so the wallet,
  release, dispute and refund still cannot be forged from the browser.
- `escrow-proofs` is a **private** storage bucket; dispatch photos and dispute
  photos are compressed in-browser and stored as `data:image/` payloads that the
  gateway validates and caps at 1.6 MB each before they reach the order record.
- `/messages/<chatId>` blocks phone numbers and WhatsApp links until an order is
  `FUNDS_HELD_IN_ESCROW` or later; contact details live on the order page.
- Releasing money and opening a dispute take a second explicit tap
  (`confirmGoodsReceived` / `submitOrderIssue`), never `window.confirm` — a
  native dialog is dismissed by automation and by some in-app browsers, which
  silently swallowed the release click.
- `functions/test/marketplace-pages.test.js` walks every `onclick`/`onchange` in
  `index.html`, `marketplace.js` and `owner.js` and fails if a handler has no
  definition. `confirmGoodsReceived` shipped rendered-but-undefined once and
  the release button did nothing, so a new inline handler needs a test-visible
  global.
- Product photos go through `product-photos.js`: `productPhotoSource(product)`
  returns `{ src, sample }` and every card, the product gallery, the seller
  inventory and the products feed use it. A listing with no upload must never
  show a random picture, so the module maps the title/category (description
  only as a second pass) onto a curated photo in `/images/products/` and the
  card carries the cream `Sample photo` chip (`.sf-sample-photo` in
  `index.html`). Placeholder hosts (`picsum.photos`, `placehold.co`, …) count as
  "no photo", which is how the old demo rows were repaired. The demo rows in
  `public.products` now carry site-relative `image_url`/`image_urls`.
- Every file in `images/products/` must be credited in `credits.html`, which the
  footer links as "Photo Credits"; `functions/test/product-photos.test.js`
  enforces both directions and that each asset is a real JPEG. Photos are
  square 900px JPEGs (one asset per grid, gallery and thumbnail). Bump
  `product-photos.js?v=`, `/owner.js?v=` + `/marketplace.js?v=` in
  `index.html`, `SW_ASSET_VERSION` and the `sw.js` fallback together.
- `services/` is layered: `router.mjs`, `routes.mjs` and `session.mjs` are the
  frozen navigation core, and `contracts.mjs`, `catalogue.mjs`,
  `marketplace.mjs`, `escrow.mjs`, `pipelines.mjs`, `boundary.mjs` and
  `health.mjs` are the domain layer. The core never imports the domain and the
  domain never imports the core; `functions/test/service-wiring.test.js` and
  `SYSTEM_ARCHITECTURE.md` describe and enforce the split.
- Every value crossing a boundary is validated by `services/contracts.mjs`
  (`validateBusiness`, `validateProduct`, `validateWallet`,
  `validateDirectoryFilters`, `validateSlug`, `validateSessionUser`). Validators
  return `{ ok, value, issues }`, never throw, and sanitise instead of passing a
  raw row through — a nameless row is dropped, not painted blank.
- Directory reads go through `createCatalogueClient` in
  `services/catalogue.mjs`: a 60 s TTL cache keyed by the filter shape plus
  in-flight de-duplication, so `/onitsha → /lagos → /onitsha` costs two
  requests. `window.sfCatalogue.stats()` reports hits/misses/deduped. The
  directory merge is `mergeListings` from the same module; do not reintroduce a
  local merge.
- Background work is an event-driven workflow in `services/pipelines.mjs`
  (`createCorePipelines`), never a `setTimeout` chain in a click handler. Each
  workflow has a cooldown that collapses bursts, runs on a microtask so it never
  delays the emitting action, and only touches caches, the wallet and the audit
  log. `window.sfPipelines.stats()/history()` are the diagnostics.
- `services/boundary.mjs` wraps the router render callback. The first throw is
  logged; the second consecutive throw for the same scope paints
  `#sf-route-recovery` with one retry action and never changes the URL. Async
  data calls use `guardAsync()` so a failure returns a fallback instead of
  rejecting into a blank page.
- `window.sfHealth()` (`services/health.mjs`) is the support diagnostic: router,
  session, event bus, recent log errors and optional live auth/Supabase probes,
  each with a timeout. A probe that never answers is reported, never awaited
  forever.
- The product row is built by `buildProductDraft()` and checked by
  `validateDraft()` in `services/marketplace.mjs`; `publishProductListing()` is
  the only product writer. Listing moderation (`validateListing`) and the wallet
  maths (`walletSummary`, `canWithdraw` in `services/escrow.mjs`) live in the
  domain layer too, so `owner.js` and `marketplace.js` keep only the DOM.
- Every business shows a photo. `services/business-photos.js` maps a category to
  a shipped `/images/products/` cover and `businessCoverPhoto()` returns
  `{ src, position, family }`, deterministic per shop so neighbouring cards in
  one category never look like the same storefront. A `coverPhoto` already
  stored on `businesses.data` (written by the catalogue backfill) wins, and
  `scripts/build-sitemap.mjs` copies `coverPhoto`/`coverPosition` into
  `data/listings.json` so a first paint and the live row agree.
  `renderBusinessBanner()` in `owner.js` renders `.sf-banner-photo` (an
  absolutely positioned cover under the veil, with the palette placeholder
  while it decodes). `businessHasOwnPhoto()` is only about a vendor upload
  (`https:` or `data:`), never a shipped catalogue asset.
- Every catalogue template in `services/aiCatalog.mjs` names a `photo` key from
  `product-photos.js`, so a generated row carries a real picture of that exact
  item instead of a keyword guess: `buildAiProducts()` returns
  `image`/`photoKey` and `writeCatalogPlan()` stores them. `functions/test`
  fails if a template names a photo key that does not exist or a file that does
  not ship.
- Generated catalogue rows are not crawlable. `productIsPublic()` in
  `functions/sitemap.js` rejects `generated: true` / `source: "ai_catalog"`,
  because 4–6 templates repeated across 1,578 shops would be 7,000 doorway
  pages. Only a vendor's own listing earns a `/product` URL.
- `BUSINESS_PHOTO_RULES` matches `health`, `food` and `hospitality` before the
  catch-all `provisions`/`services` families, so a pharmacy never shows a repair
  bench and a restaurant never shows a supermarket shelf. A new category gets a
  family here, not a new asset: every cover is a shipped `/images/products/` file.
- A shipped photo is a stand-in even when it sits on the row.
  `productPhotoSource()` returns `sample: true` for any `src` under
  `/images/products/`, because the catalogue backfill writes those paths into
  `image_url`; only a vendor upload (`data:`) clears the `Sample photo` chip.
- The products feed orders by the table's own `created_at` column, not by
  `data`, so `scripts/ai-catalog-plan.mjs` stamps each generated row with a
  `createdAt` that `scripts/backfill-ai-catalog.py` writes into the column.
  Rows are staggered by `FEED_STAGGER_MS` across shops; one shared timestamp
  stacked a single shop's whole shelf on the first page.
- `productRouteId()` (identical in `functions/sitemap.js` and `owner.js`) is a
  six-character tail of an FNV-1a hash of the whole product id. Truncating the
  id itself made every product of a shop whose id ends in the same word
  (`…-market`) collide on one URL and silently drop pages from the sitemap.
- `scripts/ai-catalog-plan.mjs` is the one source of truth for the backfill:
  `buildCatalogPlan({ businesses, now })` returns each shop's cover and 4–6
  product rows shaped by `buildProductDraft()`, deterministically, so applying
  it twice writes the same rows. `scripts/backfill-ai-catalog.py` reads the live
  businesses with the publishable key, runs the Node planner and upserts with
  one `jsonb_to_recordset` statement per set — a statement per row over the
  eu-west-1 pooler takes minutes. It needs `SUPABASE_DB_*` from `.env`; the
  service-role key is not used. `--dry-run` plans without writing.
- Posting is optimistic. `publishProductListing()` paints the item into
  `myInventory` and the open feed first, registers it with
  `catalogueClient.addOptimistic()` (`window.sfCatalogue`), then confirms it with
  `settleOptimistic(tempId, row)` or removes it with `dropOptimistic(tempId)` if
  the write fails. The inventory re-read and the search-index refresh run behind
  the success card (`void Promise.allSettled`), never on the critical path. The
  client merges pending rows into the first page only, and only when they match
  the visitor's city/category/search.
- Product photos are resized in the browser before upload: `compressImageFile()`
  caps the long edge at `PRODUCT_IMAGE_MAX_EDGE` (1200) at
  `PRODUCT_IMAGE_QUALITY` (0.82), encodes WebP when the canvas supports it and
  decodes through `createImageBitmap` when available. `productImageTarget()` is
  the pure box calculation the tests assert.
- The post-product page and the inventory panel swap between a gate, a skeleton
  and a form, so they sit in a reserved stage (`.sf-stage` 560px,
  `.sf-stage--inventory` 300px). The unresolved paint is
  `#post-product-skeleton`, never the sign-in card, so a signed-in vendor never
  sees the page jump from "Sign in" to the form.
