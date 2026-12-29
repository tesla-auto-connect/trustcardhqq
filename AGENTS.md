# SwiftFind HQ — repository notes

Static marketplace front end + Firebase backend for an Africa-wide verified
business directory with WhatsApp contact, free claims, seller KYC and a buyer
products feed.

## Layout

- `index.html` — single-page UI (directory, auth, dashboard, products feed,
  Guide Manual tabs, free claim/verification modal, KYC).
- `owner.js` — ES module for all client behaviour: auth, directory rendering,
  dashboard, KYC UI, inventory, claims, products feed, admin verification.
- `app.js` — legacy sheet renderer that no page loads; kept in step with the
  verified-shop logic in `owner.js`.
- `functions/` — optional Node domain logic for tests and future Blaze
  deployments. The live app does **not** deploy or call Cloud Functions.
- `firestore.rules` — public directory, owner updates, client-written products,
  client KYC submissions, free claims, lead counters and reviews.
- `scripts/import-nigeria-businesses.js` — strict phone-only importer covering
  27 Nigerian commercial hubs via OpenStreetMap/Overpass. When
  `GOOGLE_PLACES_API_KEY` is set it also queries Google Places Text Search and
  Place Details. It enriches phone-less listings and creates deduplicated
  `osm-*` / `google-*` businesses; it never creates a listing without a valid
  13-digit `23470/23480/23481/23490/23491` mobile number.
- `.github/workflows/auto-import.yml` — the production 2:00 AM WAT daily import
  (`0 1 * * *` UTC) using the strict importer and optional Google Places.
- `.github/workflows/import-nigeria-businesses.yml` — weekly/manual importer run
  using the same strict rules.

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

Local UI: `python3 -m http.server 12001` in the repo root. The app expects the
Firebase web SDK config already embedded in `owner.js`.

## Invariants

- There is no billing, checkout, escrow, payout or paid placement anywhere in
  the app. Do not reintroduce a payment SDK, price, fee, payment reference or
  payment collection. The directory, claiming and the Verified badge are free.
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
- Every card and profile shows the public trust ledger: status
  (Active Verified / Unverified · Proceed with Caution / Suspended · Do Not Pay),
  verified-since date and badge countdown.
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
- The public directory hides every business without a valid 13-digit Nigerian
  mobile number, so each visible card has a direct WhatsApp action. The
  crowdsourced "Add Phone / WhatsApp" modal has been removed.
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
- Directory listings are cached in `localStorage` as JSON, so a Firestore
  Timestamp comes back as `{ seconds, nanoseconds }`. `ledgerMillis()` in
  `owner.js` and `app.js` understands that shape; anything that compares
  `verifiedUntil` directly will read a live badge as expired.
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
- Referral milestones request free priority admin verification. They never grant
  the badge and never create a paid placement.
