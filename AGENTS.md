# SwiftFind HQ — repository notes

Static marketplace front end + Firebase backend for a Nigeria-focused verified
business directory with WhatsApp contact, Paystack escrow, seller KYC, and a
buyer products feed.

## Layout

- `index.html` — single-page UI (directory, auth, dashboard, products feed,
  Guide Manual tabs, escrow, KYC and payout-gate modals).
- `owner.js` — ES module for all client behaviour: auth, directory rendering,
  dashboard, KYC UI, inventory, claims, products feed, Paystack escrow.
- `functions/` — optional Node domain logic retained for tests and future Blaze
  deployments. The live app does **not** deploy or call Cloud Functions.
- `firestore.rules` — public directory, owner updates, client-written products,
  client KYC submissions, claims, lead counters, and escrow orders.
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
npm test                 # node:test suite (75 tests)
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
  `owner.js`, the capped fee function in `firestore.rules`, and
  `ESCROW_PLATFORM_FEE_PERCENT=3`. Change all together.
- Escrow range is NGN 500–5,000,000; buyer pays item + fee, seller receives item.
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
- Product writes require a verified `seller_kyc/{uid}` and a business owned by
  the seller. Stock/renewal updates may only touch `in_stock` / `expires_at`.
- The public directory hides every business without a valid 13-digit Nigerian
  mobile number, so each visible card has a direct WhatsApp action. The
  crowdsourced "Add Phone / WhatsApp" modal has been removed.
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
