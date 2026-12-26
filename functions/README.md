# Firebase Functions (optional legacy deployment)

The current website does not call Cloud Functions. Its hosted Paystack
checkout opens directly, payment confirmation is handled manually by an admin,
and service requests, referral credits/rewards, and buyer inquiry counts use
Firestore transactions and the security rules. Deploy the reviewed rules for
these client-side flows:

```sh
firebase deploy --only firestore:rules --project swiftfind-cacc3
```

Because these flows are client-side on Spark, referral and inquiry counts are
more vulnerable to abuse than when enforced by trusted server code. Paid badges
are not activated by the client: verify Paystack payment manually before
updating the protected fields on the owner's `businesses/{uid}` document. Set
`isTopVerified` and `verified` to `true`, set `verifiedAt` to the current
timestamp, set both `verifiedUntil` and `verifiedExpiresAt` to 30 days later,
and record the reference in `topVerifiedPaymentReference`.

The functions in this directory remain available for projects that choose to
deploy the server-verified payment/webhook and callable implementations.
Those implementations require a Firebase project with Functions support and,
for scheduled badge expiry, Cloud Scheduler. Set the Paystack secret only as a
Firebase secret; never put it in `owner.js`, `index.html`, or another public
client file. If enabled, configure the Paystack webhook URL as
`https://us-central1-swiftfind-cacc3.cloudfunctions.net/paystackWebhook`.
