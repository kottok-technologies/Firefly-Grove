# Privacy policy publication

Developer: Kottok Technologies. Privacy/deletion contact: kottok.technologies@gmail.com (confirmed by the developer).

Public URL:

https://www.kottok-technologies.com/games/fireflygrove/privacy-policy.html

The same page includes an externally accessible deletion-request section at:

https://www.kottok-technologies.com/games/fireflygrove/privacy-policy.html#delete-data

The company website owns both public documents under public/games/fireflygrove/. Its exact www mappings take precedence over the game mapping. Legacy API paths redirect to the apex website. Keep the delete-data anchor intact.

To refresh the offline Settings reader, run node scripts/sync-privacy.mjs with the path to the reviewed privacy-policy.html from the website checkout. Commit both generated files. The game never downloads HTML into the reader. Publishing website edits does not require an app release. Installed offline copies update with the next app release.

## Handling deletion requests

For a verified account-deletion request, include every linked Kai consent record in the review. Delete each stored Kai session using that record’s live or test environment before removing its consent record. The app’s consent deletion endpoint removes one installation’s Kai session and consent record. Use the verified support process to handle the full game profile and associated records.

The page provides a public email-based request process. Settings displays the server-issued Player ID once registered, falling back to the device's local ID before online registration. Ask the requester for that ID and username, never a password, bearer token or Google OAuth token. Verify ownership with the minimum information necessary before any deletion. Do not treat a public username or tag alone as sufficient proof.

A verified online deletion needs to cover the player's profile and token-hash authentication record; player-partition race/active records and permanent heart-credit receipts; and associated daily race/heart scores and ranking rows. Maintain the affected ranking totals consistently. This document does not implement or authorize an automatic destructive deletion command. Record completion and explain any necessary legal/security retention. Operational logs expire after 30 days; point-in-time database backups can retain earlier records for up to 35 days. Daily data has a 92-day TTL and asynchronous physical cleanup.

Deleting local storage is separate from deleting the AWS profile or Google Saved Games. Explain that the requester should stop cloud syncing on all devices and manage the game's Google-held data in Google Play Games/account controls so an old snapshot does not restore the profile. Do not delete a user's Google account. Support emails contain personal information and should be handled only by authorized support staff.

## Before Play submission

Ensure the Play Data safety answers match actual app and SDK behavior. Google Play Games has its own analytics/diagnostics collection and the integrated AdMob SDK has its own data handling. The October 30 policy update describes rewarded ads; verify it on the public website before distributing an ad-enabled release. See ADS.md. Target-audience/Families declarations are separate from this policy. Review the policy when adding ads, analytics, new data fields or new retention practices; do not silently rely on this version for those changes.

References:

- https://support.google.com/googleplay/android-developer/answer/10144311
- https://developer.android.com/games/pgs/data-collection
- https://developer.android.com/games/pgs/savedgames
- https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Point-in-time-recovery.html
