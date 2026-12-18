# Daily placement rewards

Both the daily speed board and journey hearts board award journey tools:

| Final rank | Hints | Firefly reveals |
| --- | --- | --- |
| 1 | 5 | 3 |
| 2–3 | 3 | 2 |
| 4–10 | 1 | 1 |

Players may collect from both boards for the same UTC date. Hearts ties use
the existing competition ranking (1, 1, 3), so all players sharing a rank
get its full tier, even if this produces more than ten recipients. Speed
uses its existing ordered ranking and tie breakers. Offline practice does
not qualify. Rewards require no ad and have no cash value.

## Collection and finalization

Finalized prizes collect automatically on app launch, foreground/resume,
reconnection, and completion of optional leaderboard setup. The app updates
the inventory and shows a short confirmation rather than a blocking dialog.
Checks require opted-in online access and current k-ID permissions. Repeated
lifecycle events share one request sequence and are throttled to once per
five minutes; temporary failures back off before the next foreground retry.

Open **Leaderboard rewards** on Home, or **Placement rewards for this date**
from either leaderboard to check history or use **Collect now** as a retry.
The screen defaults to yesterday. **Refresh and collect** explicitly retries
automatic catch-up as well as refreshing the selected date.

Hearts closes at midnight UTC after the competition day. Speed closes
36 hours after that midnight, allowing every previously started run its
existing 36-hour lifetime. For example, October 27 speed prizes unlock
October 29 at 12:00 UTC. The UI shows the local unlock time. No timer or
scheduled AWS job is required: authenticated claims evaluate final rankings
on demand. An unclaimed prize expires 90 days after the competition ends,
before leaderboard storage expires. Existing receipts remain retrievable.

## Integrity and saves

`POST /api/v1/rewards/collect` discovers and collects final prizes for the
authenticated player. A page covers at most 14 competition dates, reading at
most 56 exact score/receipt keys with one consistent DynamoDB BatchGet and
bounded retries for unprocessed keys. Missing participation needs no rank
query; existing receipts are returned unchanged. Eligibility uses the same
top-ten count and conditional receipt write as manual claims. There is no
table scan, public-board download, new index, or background scheduled job.
Each player is limited to 12 collection requests per minute.

First use catches up the complete 90-day claim window in at most seven pages,
starting no earlier than account creation when that timestamp is available.
After a successful sweep, subsequent checks start two days before the last
checked UTC day, revisiting the speed board's delayed unlock. Failed sweeps
keep already saved rewards and retry from the previous checkpoint. The
checkpoint is a local optimization and is deliberately excluded from cloud
backups; restoring a backup rediscovers server receipts, while the backed-up
inventory and receipt markers still prevent duplicate additions. Profile
switches, permission loss, backgrounding, and cloud restoration stop an
in-flight collection from crediting the wrong or unavailable save.

This requires deployment of the updated Lambda through the existing Terraform
pipeline and a subsequent requested app build. No Terraform schema, IAM, or
route changes are needed; BatchGetItem is already used for leaderboard names.
Until the new endpoint is deployed, automatic requests back off on 404 and
the existing per-date manual claim remains available. No production apply,
version bump, or signed release build is part of this source change.

`POST /api/v1/rewards/claim` accepts only a board and date as input. The
authenticated profile determines the player; server rankings determine the
prize. Client-supplied amounts and ranks are ignored. Invalid dates, open
competitions, nonwinning ranks, expired claims and unauthenticated requests
are rejected. Claims are rate limited.

The reward screen uses authenticated `GET /api/v1/rewards?board=...&day=...`
for eligibility. Both this check and the claim use a bounded count: at most
ten strictly higher hearts scores, or eleven speed entries including the
player's own entry. They never calculate a full personal leaderboard rank
or fetch display names. Hearts ties therefore remain eligible even when
the player is not among the first 50 displayed entries.

DynamoDB stores one permanent `PRIZE#<board>:<date>` receipt under the player
partition using a conditional write. Retries and concurrent requests return
the original receipt. No new table, IAM action or API route is needed: the
existing Terraform-managed table, UpdateItem permission and proxy route
cover this endpoint. Deploy the changed Lambda through the normal reviewed
Terraform pipeline; this document does not authorize applying production.

The app saves the receipt marker and updated inventory in one localStorage
snapshot. Storage failure rolls back memory and permits retrying the same
server receipt. Duplicate requests for a prize share one pending promise.
Receipt markers are scoped to server origin and player ID and accompany the
same production profile and inventory in cloud saves. Legacy saves migrate
without losing tools.

Inventory remains a local, whole-save system, like milestone/ad perks.
This does not provide a server wallet, anti-cheat attestation, or live balance
merging across devices. Restoring an older complete save rolls back its tools
and receipt markers together; separate devices may diverge until the user
chooses a complete cloud save. Conditional server receipts prevent duplicate
server awards, not modified clients or arbitrary local save manipulation.

Ads remain parked. Automatic and manual collection use the existing online
opt-in and ranking/public-profile permission checks, including server-side
k-ID authorization. This change does not alter advertising consent or the
remaining all-ages release requirements. No version bump or signed app build
is needed for code review; a backend deployment and a later app build are
required for device use.
