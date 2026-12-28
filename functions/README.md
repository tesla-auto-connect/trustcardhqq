# Firebase Functions

These functions enforce Paystack payment verification, referral milestones,
inquiry counts, reviews, reports, and paid service intake on the server. They
use the existing `businesses`, `service_requests`, and `buyer_inquiry_events`
collections; protected business fields are written only with the Admin SDK.

## Paystack setup

Create a monthly ₦5,000 NGN plan in Paystack and note its plan code. The
Functions code reads `PAYSTACK_SECRET_KEY` from `process.env`, so local/manual
deployments use `functions/.env`:

```dotenv
PAYSTACK_SECRET_KEY=sk_live_...
PAYSTACK_PUBLIC_KEY=pk_live_506911fdf192d219ddd8ef73eb30a3133c45dfe8
PAYSTACK_TOP_VERIFIED_PLAN_CODE=PLN_...
PAYSTACK_TOP_VERIFIED_ONE_TIME_AMOUNT_KOBO=500000
```

`functions/.env` is gitignored. Keep its permissions at `600`, never commit it,
and never paste the secret into client-side code. For CI, add
`PAYSTACK_SECRET_KEY` as a GitHub Actions secret; the deploy workflow writes it
to the ignored `.env.swiftfind-cacc3` file at deploy time.

For an optional one-time 30-day badge checkout, set
`PAYSTACK_TOP_VERIFIED_ONE_TIME_AMOUNT_KOBO` to its NGN amount in kobo. If it is
unset, only the monthly subscription is offered.

Deploy only the functions after changing `.env`:

```sh
firebase deploy --only functions --project swiftfind-cacc3
```

The CLI prints `Loaded environment variables from .env` when the file is read.
For a full app deploy, use:

```sh
firebase deploy --only functions,hosting,firestore:rules --project swiftfind-cacc3
```

Configure the Paystack webhook to call
`https://us-central1-swiftfind-cacc3.cloudfunctions.net/paystackWebhook`.
The endpoint verifies Paystack's HMAC SHA-512 signature and processes
`charge.success`, `subscription.create`, and `subscription.disable`. Badge
payments and service orders are verified against Paystack's transaction API
and recorded idempotently under `payments/{reference-hash}`. The Admin service
orders feed uses `service_requests`.

Paid service prices are server-controlled: Physical Shop Verification is
₦20,000, Custom .com.ng Website is ₦35,000, and Google Maps & WhatsApp Catalog
Setup is ₦15,000. Cloud Functions deployment requires the Firebase project to
have billing and the Functions, Build, and Scheduler services enabled. The
daily badge lifecycle job also requires Cloud Scheduler.

## Marketplace APIs and moderation

Hosting rewrites `/api/**` to the `api` function. Every endpoint below validates
its input server-side; protected routes require a Firebase ID token in
`Authorization: Bearer <token>`.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/listings/phone` | Crowdsourced shop phone capture. Sanitizes Nigerian numbers, cross-checks Google Places, and refuses to overwrite a different existing number. |
| `POST /api/kyc/verify-nin` | Salted SHA-256 NIN hash, Dojah NIMC lookup, NIN-slip upload, selfie face match (>= 80%), duplicate-NIN rejection, fake-pattern screening, and the strict 17+ age gate. |
| `POST /api/kyc/payout-account` | Resolves the NUBAN through Paystack (or Flutterwave) and locks the payout name to the verified NIN name. |
| `POST /api/kyc/request-otp` / `verify-otp` | Termii 6-digit OTP for business claims. |
| `POST /api/claims/verify` | Google official-phone impersonation check plus 500 m GPS radius (or CAC document for admin review). |
| `POST /api/claims/submit` | Creates the claim request only after the OTP and location checks pass. |
| `POST /api/uploads/cloudinary-signature` | Signed Cloudinary upload for compressed product photos. |

Product writes are callable functions (`createProduct`, `setProductStock`,
`renewProduct`, `deleteProduct`). `createProduct` runs the scam/off-platform
text scan, the NGN 1,000 minimum and outlier price check, and the perceptual
image-hash reuse check before setting `status` to `active` or `flagged`.
Seller KYC and trust records live in `seller_kyc/{uid}` and are written only by
the Admin SDK.

`payoutEscrowOnRelease` watches `escrow_orders`. When a buyer confirms receipt
(status `ready_for_payout`) it reads `ESCROW_PLATFORM_FEE_PERCENT` (default 3,
minimum ₦400, capped at ₦5,000), re-checks the seller's KYC and bank-name lock, transfers the
net item price to the seller, and records the platform fee in the admin Paystack
balance (or sends it to `ADMIN_PAYOUT_*` when configured). Three completed escrow
sales move a seller from `probation` to `verified`; three unique reports in seven
days auto-suspend a shop and flag its products.

The Blaze-only callable `verifyNinAndReleasePayout` is the strict release gate.
It requires the seller's 11-digit NIN, live selfie, NIN-slip image and bank
details; verifies NIMC and the 80% face match; rejects underage sellers and
duplicate NINs; resolves the NUBAN through Paystack; requires the bank account
name to match the NIN name; then transfers the net item price and the
3% platform fee (minimum ₦400, capped at ₦5,000). On the Spark plan the client writes `payout_requests` for
one-click admin release instead, so the platform stays on free Firebase while
the fund-movement function remains ready for Blaze.

Add the new secrets to `functions/.env` before deploying:

```dotenv
GOOGLE_MAPS_API_KEY=
KYC_PROVIDER=dojah
KYC_APP_ID=
KYC_API_KEY=
NIN_HASH_SALT=
PAYMENT_PROVIDER=paystack
FLUTTERWAVE_SECRET_KEY=
ESCROW_PLATFORM_FEE_PERCENT=3
TERMII_API_KEY=
TERMII_SENDER_ID=SwiftFind
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Deploy the marketplace in this order so the new collections are protected
before the UI starts writing to them:

```bash
firebase deploy --only firestore:rules
firebase deploy --only functions
firebase deploy --only hosting
```

`firebase.json` rewrites `/api/**` to the `api` function, so the phone capture,
KYC, claim, and Cloudinary signature endpoints are same-origin in production.

## Paystack initialization troubleshooting

All Paystack callables now read the secret from `process.env.PAYSTACK_SECRET_KEY`
instead of binding `defineSecret`, so a missing Secret Manager value cannot fail
the function before its handler runs. Missing configuration returns
`failed-precondition` with a direct instruction to add the key to
`functions/.env`.

`paystackRequest` logs the exact failure under `[Paystack]`:

- network failure: request path, error message, and stack;
- non-JSON response: HTTP status, status text, and a body snippet;
- API rejection: HTTP status, Paystack `message`, and the full response object.

Paystack amounts are always sent in kobo. Top Verified uses
`TOP_VERIFIED_AMOUNT_KOBO` (500000 = ₦5,000), and paid services use
`SERVICE_PRICES_KOBO`. The client sends `currency: "NGN"` to Paystack Inline,
and the server verifies `transactionData.currency === "NGN"` before activating a
badge or service order. Both checkout paths validate the customer email before
creating a payment intent.

## Service checkout troubleshooting

`beginServiceCheckout` deliberately does not bind `PAYSTACK_SECRET_KEY`. It only
creates a pending `payment_intents` document and returns the public key, so a
missing secret no longer fails service payments before Paystack opens. The
secret is required only by `verifyPaidServicePayment` and the badge verification
paths.

If the "Request a Service" modal fails:

1. Check the `beginServiceCheckout` log entry. Non-validation failures include
   the error code and stack.
2. Confirm `PAYSTACK_PUBLIC_KEY` is present in the deployed Functions
   environment.
3. Confirm the function can write to `payment_intents` with the Admin SDK.
4. Confirm the selected service exactly matches one of the three server-side
   service names. The modal and backend both use `SERVICE_PRICES_KOBO`.

The frontend logs the full callable error to the console and maps Firebase error
codes to actionable red-banner messages. The pay button is always re-enabled
after a failed initialization.

## Buyer engagement tracking

`trackBusinessEngagement` is an unauthenticated callable that records
`profile_view`, `whatsapp_click`, and `call_click` events. It maintains
`profile_views`, `whatsapp_clicks`, `call_clicks`, `buyer_inquiries`,
`buyer_inquiries_month`, `last_profile_view_at`, and `last_inquiry_at` on the
business document. Profile views are counted once per browser session; every
WhatsApp or Call Direct tap increments the matching click counter and the
combined `buyer_inquiries`. Raw events are stored in
`business_engagement_events` and review-gating sessions in
`buyer_inquiry_events`; both are server-only collections.

## Badge lifecycle and upsells

`expireTopVerifiedBadges` runs daily (Africa/Lagos). It:

- queues a WhatsApp renewal reminder in `vendor_notifications` three days before
  `badge_expires_at`, including the month's buyer inquiries and the Paystack
  renewal link (`/dashboard?renew=top_verified`);
- downgrades expired badges with no active recurring Paystack subscription,
  removes the Top Verified status (and therefore the pinned gold border), and
  queues an expiry notice;
- queues a one-time proof-of-demand upsell for free listings that reach five
  profile views or buyer inquiries.

Queued messages appear in the Admin Control Center with a one-tap WhatsApp
link. Badge activation now requires a CAC RC/BN number and a live shop photo or
shop-front video URL for Tier 1 · Digital Verified.

## Buyer request lead router

`submitBuyerRequest` is an unauthenticated callable used by the "Broadcast to
Top Verified Shops" form on city and category pages. It validates the three
buyer fields (need, city, WhatsApp number), saves the request under
`buyer_requests`, and selects up to five active Top Verified businesses in the
matching city and category. Each selected vendor gets a `buyer_lead` entry in
`vendor_notifications` containing the buyer's request and a direct
`https://wa.me/<buyer-phone>` link.

The callable also increments `platform_metrics/overview`
(`total_buyer_requests`, `total_buyer_leads_routed`) for the Admin revenue bar.
Requests are deduplicated for ten minutes and rate-limited per buyer phone.

Automatic WhatsApp delivery uses the Meta WhatsApp Cloud API when these
Functions environment variables are set:

```dotenv
WHATSAPP_ACCESS_TOKEN=...
WHATSAPP_PHONE_NUMBER_ID=...
```

Use a dedicated system-user token limited to `whatsapp_business_messaging`.
When the variables are absent, leads stay `queued` in the Admin Control Center
for one-tap manual sending; the buyer request is still saved and counted.
Meta may require an approved message template for business-initiated messages
outside a 24-hour customer service window.

Run the domain tests with:

```sh
cd functions
npm test
```

The dynamic sitemap is served at `https://swiftfindhq.com.ng/api/sitemap.xml`.
The deployment workflow does not run the sitemap generator; run
`npm --prefix functions run build:sitemap` with Firestore credentials before a
manual hosting deploy when you want to refresh the static `sitemap.xml`.
