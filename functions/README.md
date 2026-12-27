# Firebase Functions

These functions enforce Paystack payment verification, referral milestones,
inquiry counts, reviews, reports, and paid service intake on the server. They
use the existing `businesses`, `service_requests`, and `buyer_inquiry_events`
collections; protected business fields are written only with the Admin SDK.

## Paystack setup

Create a monthly ₦5,000 NGN plan in Paystack and note its plan code. The
automatic GitHub deployment reads `PAYSTACK_PUBLIC_KEY` and
`PAYSTACK_TOP_VERIFIED_PLAN_CODE` from repository Actions variables and writes
them to an ignored `.env.swiftfind-cacc3` file during deployment. Set those
variables before merging. For a local/manual deployment, use an untracked
`.env.swiftfind-cacc3` file in this directory:

```dotenv
PAYSTACK_PUBLIC_KEY=pk_live_...
PAYSTACK_TOP_VERIFIED_PLAN_CODE=PLN_...
```

For an optional one-time 30-day badge checkout, also set the
`PAYSTACK_TOP_VERIFIED_ONE_TIME_AMOUNT_KOBO` repository Actions variable (or
local parameter) to its NGN amount in kobo. If it is unset, only the monthly
subscription is offered. Never put the Paystack secret key in an environment
file or client source. Store it as a Firebase secret:

```sh
firebase functions:secrets:set PAYSTACK_SECRET_KEY --project swiftfind-cacc3
firebase deploy --only functions,firestore:rules,hosting --project swiftfind-cacc3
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
