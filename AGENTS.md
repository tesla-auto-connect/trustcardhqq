# SwiftFind HQ — repository notes

Static marketplace front end + Firebase backend for a Nigeria-focused verified
business directory with WhatsApp contact, Paystack escrow, seller KYC, and a
buyer products feed.

## Layout

- `index.html` — single-page UI (directory, auth, dashboard, products feed, modals).
- `owner.js` — ES module for all client behaviour: auth, directory rendering,
  dashboard, KYC UI, inventory, claims, products feed, Paystack escrow.
- `functions/index.js` — callable/trigger/schedule exports (badges, engagement,
  reviews, reports, escrow confirmation, sitemap).
- `functions/api.js` — REST surface served at `/api/**` (phone capture, KYC,
  OTP, claims, Cloudinary signature).
- `functions/products.js` — seller inventory callables and moderation gate.
- `functions/escrow-payout.js` — escrow release trigger (4% split).
- `functions/lib/` — phone, KYC, Google Places, moderation, escrow, Termii,
  Cloudinary, Paystack/Flutterwave helpers.
- `firestore.rules` — public directory, owner updates, product read-only feed,
  escrow order creation/release, server-only KYC/claim collections.

## Commands

```bash
cd functions
npm install
npm test                 # node:test suite (66 tests)
node --check index.js    # syntax smoke
firebase deploy --only firestore:rules
firebase deploy --only functions
firebase deploy --only hosting
```

Local UI: `python3 -m http.server 12001` in the repo root. The app expects the
Firebase web SDK config already embedded in `owner.js`.

## Invariants

- Escrow fee is 4%: `ESCROW_FEE_RATE = 0.04` in `owner.js`,
  `math.floor(itemPrice * 4 / 100)` in `firestore.rules`, and
  `ESCROW_PLATFORM_FEE_PERCENT=4`. Change all three together.
- Escrow range is NGN 500–5,000,000; buyer pays item + fee, seller receives item.
- Clients never write `products`, `seller_kyc`, `claim_otp_requests`,
  `claim_verifications`, or `claim_requests`; those go through Admin SDK paths.
- Business counters (`lead_clicks`, `completed_escrow_count`, `trust_status`,
  `kyc_status`, `is_google_verified`) are server-owned.
- Seller probation lasts until 3 completed escrow payouts; 3 unique reports in
  7 days auto-suspends the shop and flags its products.
- Secrets live in `.env` / `.env.local` / `functions/.env` (gitignored). Only
  `.env.example` files are committed.
