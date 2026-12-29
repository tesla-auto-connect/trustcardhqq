# Firebase Functions (optional)

The live app runs entirely on static hosting plus Firestore rules. These
functions are retained only for optional Blaze deployments: directory
publishing, reviews, reports, inquiry counts, KYC and sitemap generation.
There is no billing, checkout or money-movement code.

## Deploy

```sh
firebase deploy --only functions --project swiftfind-cacc3
```

Set the optional integration keys from `.env.example` in `functions/.env`
(gitignored) or as GitHub Actions secrets. The Verified badge is free and is
granted by an admin from the client dashboard; no function or payment reference
is involved.
