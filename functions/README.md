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
hourly badge expiration job also requires Cloud Scheduler.

Run the domain tests with:

```sh
cd functions
npm test
```

The dynamic sitemap is served at `https://swiftfindhq.com.ng/api/sitemap.xml`.
