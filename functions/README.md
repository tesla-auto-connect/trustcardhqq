# Firebase Functions setup

The site uses callable functions for service requests, referral credits, inquiry
counts, and Top Verified rewards. Paystack checkout and badge activation are
handled server-side so opening a checkout URL cannot grant a badge.

1. Install the Firebase CLI and authenticate with an account that can deploy to
   the `swiftfind-cacc3` project.
2. Set the Paystack **secret** key as a Firebase secret:

   ```sh
   firebase functions:secrets:set PAYSTACK_SECRET_KEY --project swiftfind-cacc3
   ```

3. Install the function dependencies and deploy:

   ```sh
   cd functions
   npm ci
   cd ..
   firebase deploy --only functions --project swiftfind-cacc3
   ```

4. In the Paystack dashboard, configure the webhook URL
   `https://us-central1-swiftfind-cacc3.cloudfunctions.net/paystackWebhook`.
   The endpoint validates Paystack's signature and independently verifies each
   successful transaction before updating the matching business profile.
5. Review and deploy the Firestore rules alongside the functions:

   ```sh
   firebase deploy --only firestore:rules --project swiftfind-cacc3
   ```

   The rules keep subscription, referral, and inquiry counters writable only
   by trusted server functions. Public business listing reads and the current
   owner/admin profile flows remain supported.

The Paystack secret is used only by Cloud Functions. Never put it in `owner.js`,
`index.html`, or another public client file. Cloud Functions writes the
`service_requests`, `buyer_inquiry_events`, and `top_verified_payments`
collections and maintains the business referral and subscription fields.

The hourly `expireTopVerifiedBadges` job requires Cloud Scheduler, which may
require a billing account on the Firebase project.
