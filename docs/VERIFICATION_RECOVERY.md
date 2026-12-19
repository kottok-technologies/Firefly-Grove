# Account verification recovery

Google Play snapshots already include the credential for the same game profile.
Previously, restoring that profile did not recover the private native k-ID
session, so the player was asked to verify again. This change reuses the
account-linked session as described in [k-ID's cross-device session guidance](https://docs.k-id.com/concepts/access-features-consent/sessions).

## Flow and authorization

- After an explicit cloud/device-save restore, the app saves progress first and
  requests native verification recovery. Existing restored profiles with online
  participation enabled can also recover at startup/foreground if they lack
  current verification. Settings provides **Restore saved age verification**.
- The native bridge accepts only the packaged main frame and a bounded player
  credential. It creates a durable recovery nonce scoped to test/live mode and
  sends the profile credential directly to `POST /api/v1/consent/recover`.
- The backend authenticates the game profile, looks up its claimed verification,
  and reads the full source record consistently. Client-supplied player IDs,
  session IDs and verification flags are not used as authority.
- Recovery fetches the session from the correct k-ID environment. Revoked,
  deleted, prohibited, missing or conflicting sessions do not grant access.
  Disabled permissions remain disabled. A later request still checks current
  provider permissions.
- A transaction checks the original record's owner/session and creates the
  destination installation record. Retries cannot replace another account's
  claim. The original claim timestamp is retained, so recovery does not make an
  older session newer than a later verification.
- Only native code receives the session ID. It saves it privately and reloads
  `KIDSessionProvider`; `KIDAgeGate` remains responsible for PASS and permissions.
  The WebView receives a result message, never SDK identifiers, birth dates,
  emails or claim tokens.
- Progress survives unavailable recovery. A local, environment/account-scoped
  marker permits foreground/reconnection retries and avoids repeat recovery.
  Starting a new age check deliberately suppresses automatic discovery; an
  explicit subsequent save/profile recovery can still be requested.

## Existing saves and bounded lookup

The sparse `consent-by-player` index uses existing `playerId` and `state` fields
to find bound claimed consent records, including those created before this
release. Only session ID, environment and claim time are projected beyond the
key fields. Other player scores/runs lack `state` and do not populate the index.
Lookup is capped at four pages of 25 records and never scans the scores table.
Before recovery, the source is re-read consistently and checked with k-ID.

Modern records select the newest original claim time in the requested mode.
Legacy records have no environment or timestamp; one unambiguous session can
be checked with the requested environment's provider. Ambiguous older sessions
are rejected rather than choosing an older permissive record. A profile with
no associated verification cannot recover one merely because a save says it
was verified. Sandbox verification never authorizes a live-only request.

## Deployment and validation

1. Review/apply the bootstrap boundary change allowing **Query only** on the
   exact recovery index ARN.
2. Review/apply the leaderboard Terraform plan to create/backfill the index,
   extend the runtime role's same narrow permission, and update Lambda/policy HTML.
3. Wait until the index is ACTIVE, then distribute a requested app build.
4. Test two Play Store installations with the same saved game profile: verify on
   one, restore on the other, and confirm no repeated email verification. Also
   test current permission changes, revoked/deleted sessions, interrupted
   restore, offline retry, profile switching and explicit new-age-check reset.

The source change does not apply infrastructure or generate a signed release.
Native compile/lint, backend/client tests, DynamoDB integration tests and mocked
Terraform tests complement, but do not replace, the two-device live test.
