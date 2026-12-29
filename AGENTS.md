# SwiftFind HQ — repository notes

Static marketplace front end + Firebase backend for an Africa-wide verified
business directory with WhatsApp contact, 5-star reviews, Paystack escrow,
seller KYC, and a buyer products feed. Nigeria is the home market, but the
directory, the importer and the phone rules cover all 54 African countries.

## Layout

- `index.html` — single-page UI (directory, auth, dashboard, products feed,
  Guide Manual tabs, escrow, KYC and payout-gate modals).
- `owner.js` — ES module for all client behaviour: auth, directory rendering,
  dashboard, KYC UI, inventory, claims, products feed, Paystack escrow.
- `functions/` — optional Node domain logic retained for tests and future Blaze
  deployments. The live app does **not** deploy or call Cloud Functions.
- `firestore.rules` — public directory, owner updates, client-written products,
  client KYC submissions, claims, lead counters, and escrow orders.
- `scripts/import-nigeria-businesses.js` — strict phone-only importer. It
  sweeps 27 Nigerian priority hubs first, then (with `--all-cities`) every
  commercial city of all 54 African countries from `scripts/africa_geo.mjs`.
  When `GOOGLE_PLACES_API_KEY` is set it also queries Google Places Text Search
  and Place Details. It enriches phone-less listings and creates deduplicated
  `osm-*` / `google-*` businesses; it never creates a listing that lacks a
  valid African mobile phone **and** a WhatsApp number.
  Those 27 hubs are fully harvested, so a run that only sweeps them logs
  `created 0` and reports success. `--max-new <n>` caps the writes per run, which
  makes the continent sweep resumable: each run continues past the areas the
  previous one finished. The run logs `Directory now holds N businesses` and the
  same total in the step summary, so "did it grow?" is answerable from the run
  page.
- `scripts/africa_geo.mjs` — the 54-country city/bbox dataset (349 cities) plus
  `findCountry` / `countryForCity` / `citiesForCountry`. Nigeria's cities come
  from `nigeria_geo.mjs`, which stays the source for the 37-state filter.
- `scripts/africa_phone.mjs` — shared E.164 mobile validation: 54 dialling
  codes, per-country national-number lengths and mobile prefixes. Imported by
  `owner.js` (browser) and required by the importer and tests, so there is one
  definition of "valid African mobile".
- `.github/workflows/auto-import.yml` — the production 2:00 AM WAT daily import
  (`0 1 * * *` UTC) using the strict importer and optional Google Places. It
  passes `--all-cities --max-new 600`. The cron has never produced a run in this
  repository (every import run so far is a manual `workflow_dispatch`), so
  `gh run list --workflow=auto-import.yml --event=schedule` is the check to make
  before blaming the importer for a flat listing count.
- `.github/workflows/import-nigeria-businesses.yml` — weekly/manual importer run
  using the same strict rules.

## Commands

```bash
cd functions
npm install
npm test                 # node:test suite (99 tests)
node --check index.js    # syntax smoke
firebase deploy --only firestore:rules
firebase deploy --only hosting
node scripts/import-nigeria-businesses.js --dry-run
node scripts/import-nigeria-businesses.js --max-per-area=80
```

Local UI: `python3 -m http.server 12001` in the repo root. The app expects the
Firebase web SDK config already embedded in `owner.js`.

## Invariants

- Escrow fee is 3% with a ₦400 minimum and ₦5,000 cap: `ESCROW_FEE_RATE = 0.03` in
  `owner.js` (and `app.js` legacy renderer), the capped fee function in
  `firestore.rules`, and `ESCROW_PLATFORM_FEE_PERCENT=3`. Change all together.
- Escrow ledger statuses are `HELD_IN_ESCROW` → `DELIVERY_CONFIRMED` → `RELEASED`
  (`ESCROW_STATUS` in `owner.js`). Legacy lowercase orders
  (`paid_in_escrow`/`ready_for_payout`/`paid_out`) are normalised on read by
  `normalizeEscrowStatus` and still accepted by `firestore.rules` and
  `functions/lib/escrow.js` (`RELEASED_ORDER_STATUSES`).
- The buyer pays item + fee through Paystack Inline; `escrow_orders/{id}` stores
  `trackingId`, `buyerName`, `buyerEmail`, `deliveryDetails`, `paystackReference`,
  `pinHash`, `itemAmount`/`escrowFee`/`totalPaid` (plus `itemPriceNgn`/`feeNgn`/`totalNgn`).
  Only the paying uid may set `DELIVERY_CONFIRMED`; only the admin may set `RELEASED`.
- Vendors are self-serve: public profile links (`websiteUrl`, `instagramUrl`,
  `facebookUrl`) save straight to the profile, and a successful ₦5,000 Paystack
  payment lets the owner activate/renew their own 30-day badge via
  `ownerSelfServeBadgeRenewal()` (verified against `paystack_subscriptions`).
  Admin release and shop suspension stay admin-only.
- Every card and profile shows the public trust ledger: status
  (Active Verified / Unverified · Proceed with Caution / Suspended · Do Not Pay),
  verified-since date, completed escrow count and badge countdown.
- Escrow range is NGN 500–5,000,000; buyer pays item + fee, seller receives item.
- Ownership is free first, billing second. "Claim & Verify" (`startBusinessClaim`) →
  sign in → business form → `saveFreeClaimAndPreview()` runs
  `saveOwnerBusinessProfile()` with no Paystack call, then paints the finished
  1080×1920 Trust Card preview (`#claim-trust-preview`, stamped
  "Pending Verification ⚠️" via `paintTrustCard(business, url, { pending: true })`
  and `drawPendingVerificationStamp`) with the vendor's WhatsApp/Instagram
  handles. The ₦5,000 "Activate Verified Badge" block
  (`#claim-activate-billing`, `activateVerifiedBadgeFromPreview`) sits directly
  below that preview and is the only entry point to the badge checkout. Never
  put a payment wall before the free save/preview step.
- Badge payment activates itself with no admin step and no Cloud Function:
  Paystack Inline `callback` → `saveTopVerifiedSubscription` writes
  `paystack_subscriptions/{reference}` (`status: active`, `amount: 500000`,
  `activationStatus: auto_activated`, `badgeExpiresAt` = paid window) →
  `activateSelfServeBadge` updates the business. `firestore.rules`
  (`ownerSelfServeBadgeRenewal`) is what authorises that write: it re-checks the
  reference, owner, ₦5,000 amount and `status == "active"`, and caps
  `verifiedUntil` at 31 days, so the client clamps the expiry with
  `Math.min(subscription.badgeExpiresAt, now + 30 days)`.
- The badge is a one-off ₦5,000 charge for 30 days, not a Paystack recurring
  plan: Spark cannot receive renewal webhooks, so a live badge is blocked from a
  second checkout (`isTopVerifiedActive`) and the vendor renews manually after
  expiry. `expireOwnTopVerifiedBadge` downgrades a lapsed badge on sign-in through
  `ownerBadgeExpiryDowngrade`, which only accepts an already-expired badge.
- Spark caveat: the paid reference is asserted by the browser, so a determined
  owner could write their own subscription doc. Reconcile monthly against the
  Paystack dashboard using `paystack_subscriptions` (doc id == Paystack
  reference, admin-readable). Only a Blaze webhook can remove this trust
  assumption.
- The 3% fee is rounded to the nearest naira, with a ₦400 minimum and ₦5,000
  cap, in client, Firestore rules and all server payout paths. Never trust `order.feeNgn` alone.
- The Spark plan is the deployment target: browser code talks straight to
  Firestore and Paystack; there is no `/api/**` rewrite and no functions deploy.
- Clients write `products`, `seller_kyc`, `kyc_submissions`, `claim_requests`,
  `payout_requests`, and lead counters directly, constrained by `firestore.rules`.
  Raw NIN is never stored; `kyc_submissions/{uid}` keeps a peppered SHA-256 hash
  plus selfie/NIN-slip evidence. `nin_registry/{hash}` makes a NIN single-use.
- Payout gate: confirmed escrow sales show in the seller dashboard. Verified
  sellers can request payout in one click; otherwise the gate collects NIN,
  selfie, NIMC slip and a NIN-name-matched bank account. Spark records the
  request for admin release; Blaze uses `verifyNinAndReleasePayout`.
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
- Admins verify any shop for ₦0: `adminGrantVerifiedBadge()` (dashboard preview,
  `startTopVerifiedCheckout` and the control center) writes the badge fields with
  `topVerifiedPaymentStatus: "admin_grant"`, `topVerifiedGrantedBy` and a 30-day
  expiry, and never opens Paystack or writes `paystack_subscriptions`.
  `adminFreeBadgeActivation()` in the rules covers the same badge-only key set.
- Product writes require a verified `seller_kyc/{uid}` and a business owned by
  the seller. Stock/renewal updates may only touch `in_stock` / `expires_at`.
- The public directory hides every business that lacks a valid African mobile
  phone **and** a valid WhatsApp number (`listingHasContactChannels()`), so each
  visible card has a direct `wa.me` action. Numbers are stored as E.164 digits
  in `phone` / `whatsapp` plus a ready-made `waLink`; local formats such as
  `0803 123 4567` are expanded using the listing's `countryCode`/`country`
  (falling back to its city). Landlines, short codes and non-African numbers are
  rejected by `normalizeAfricanPhone`, and `firestore.rules`
  (`validAfricanMobile`) rejects them again server-side. The crowdsourced
  "Add Phone / WhatsApp" modal has been removed.
- 5-star reviews live at `businesses/{businessId}/reviews/{reviewId}`; the id is
  a hash of the business and the browser's reviewer key, so one device cannot
  review the same shop twice. `submitBusinessReview` writes the review and moves
  `averageRating`, `ratingAverage` and `reviewCount` in one transaction
  (`reviewAggregateUpdate` in the rules only allows the +1 case). Cards render
  `starRatingMarkup()`, the filter bar has a "★ 4+ Stars Only" toggle
  (`businessRating() >= 4`), and the admin control centre lists the newest
  reviews across all shops through a collection-group query. Deleting a review
  (`adminDeleteReview`) also recomputes the aggregate with
  `recalculateReviewAggregate`, which the rules allow only for the admin
  (`adminReviewAggregateUpdate`).
- A badge write is not finished until the buyer sees it. `adminGrantVerifiedBadge()`
  and `activateSelfServeBadge()` both write the full set the cards read
  (`isTopVerified`/`top_verified`, `verified`, `verifiedBadge`, `tier1Verified`,
  the `verifiedSince`/`verifiedUntil` trio, `verification_level`,
  `verification_type`, `cacVerified`, `trust_status: "verified"`), then call
  `reloadDirectoryListing()` so the rendered card flips without a reload — the
  directory only subscribes to the pinned verified page, so a listing outside it
  would otherwise keep a stale cached copy. Revoke and expiry write
  `trust_status: "unverified"`.
- The directory loads two streams, both 24 per page and both paginated by
  `loadMoreListings()`: the pinned stream `where("isTopVerified", "==", true)`
  (subscribed, so badge writes flip cards live) and the feed
  `orderBy("createdAt", "desc")` (newest imports first, and it is the only stream
  that contains listings missing the `isTopVerified` field). Do not go back to a
  single `orderBy("isTopVerified", "desc")` stream: it excludes documents without
  that field and orders the rest by document id, which buries a fresh import.
- The admin control centre's "Total Listings" tile is a
  `getCountFromServer()` count, not `adminBusinesses.length`: that snapshot is
  capped by `ADMIN_BUSINESS_PAGE_SIZE` (300) and once reported exactly 300 while
  Firestore held 562. The claimed/verified/outreach tiles are still derived from
  the capped page.
- Every `localStorage` key is a `*_KEY` string const declared at the top of
  `owner.js` (before any function reads it). A missing declaration only surfaces
  when a user clicks — `CLAIM_REQUEST_KEY` shipped undefined once and "Claim This
  Business" failed with "Could not save claim details". The suite asserts each
  `*_KEY` is declared above its first reader and runs the claim path for
  `osm-way-496851833`.
- The directory cache is a first paint, not the truth. `cachedListingNeedsRefresh()`
  re-reads an entry from Firestore when it has no `trust_status` (pre-badge
  import), no `updatedAt`, or claims a badge from a cache older than
  `DIRECTORY_CACHE_MAX_AGE_MS` (10 min). `revalidateCachedListings()` is bounded
  to `DIRECTORY_REVALIDATE_LIMIT` (6) reads, patches with `{ render: false }` and
  renders once; each id is asked once per session. Its state consts must stay
  above the cache seed at module init or they are still in their TDZ.
  `window.reloadDirectoryListingById(id)` is the public "refresh this card" call
  (app.js uses it via `revalidateAppListings()`).
- `swiftfindhq.com.ng` is served by **GitHub Pages** (CNAME), not Firebase
  Hosting, so the `?v=` query on `/owner.js?v=N` in `index.html` is the only
  cache-busting lever on the live domain — bump it in the same commit as any
  `owner.js` change, and keep the `modulepreload` link in step. The `firebase.json`
  `Cache-Control: no-cache` rules for `.js`/`.html` only affect the Firebase host
  (`swiftfind-cacc3.web.app`); Pages ignores that config. `app.js` is a legacy
  sheet renderer that no page loads, so it has no `<script>` tag to version.
- Directory listings are cached in `localStorage` as JSON, so a Firestore
  Timestamp comes back as `{ seconds, nanoseconds }`. `ledgerMillis()` in
  `owner.js` and `app.js` understands that shape; anything that compares
  `verifiedUntil` directly will read a live badge as expired.
- The gold badge, amber ring and claim button on a directory card share one
  `cardVerified` flag, and `app.js` uses `appVerifiedLevel()`/`appTrustState()`
  mirroring `businessVerificationLevel()`, so no verified shop can render
  "Unverified · Proceed with Caution" or "Claim This Business".
- Business counters (`lead_clicks`, `completed_escrow_count`, `trust_status`,
  `kyc_status`, `is_google_verified`) are otherwise trusted/admin-owned. The
  rules permit +1 lead increments and first-time phone fills only.
- Seller probation lasts until 3 completed escrow payouts; 3 unique reports in
  7 days auto-suspends the shop and flags its products.
- Secrets live in `.env` / `.env.local` / `functions/.env` (gitignored). Only
  `.env.example` files are committed.
- Seller escrow-sales queries use the automatic single-field `businessId`
  index and filter `status` client-side, so no deploy-time composite index is
  required.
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
