# Offline diary parity

Nourishing uses the same diary UI online and offline. An account-scoped IndexedDB snapshot holds saved diary data and the pending command outbox. The service worker stores public UI assets only. Private responses and photos remain in account-partitioned device storage.

## Local editing and sync

Food, water, notes, manual exercise and biometric edits use the normal diary editors. Supported calculations reuse the server's quantity, nutrition, adjustment and profile projections. Display preferences, chart preferences, profile edits, repeat items and snapshot metadata also update locally and sync in the background. New image uploads, AI recognition and uncached catalog searches require a connection.

The app persists a command before closing its editor. Storage failure keeps the form open. Reloading retains pending commands and their local effects. Reconnection verifies the account and workspace generation before replaying commands in order. Each new request uses the current server revision or the preceding save's acknowledged revision. This binding is persisted before sending. Stable operation IDs and exact retries prevent duplicate saves after a lost response. Acknowledgements reconcile saved records and temporary IDs with queue removal in one transaction.

Food edits can follow a pending addition; their references are translated when the addition is acknowledged. Reviewed note, exercise and biometric corrections retain their record revisions. A pending correction in those editors must sync before another correction can be made. Completed days and imported-record edit rules still apply.

A revision rejection refreshes the server revision and retries the same change. If the server still rejects it, the app keeps the server state, stashes a bounded sanitized record of the skipped change in the account's IndexedDB `conflictStash` (up to 50 entries), removes that pending change from the active queue, and continues with later changes. Commands from an earlier restore generation are also stashed and removed without replay. This preserves automatic non-blocking resolution while ensuring rejected offline edits remain recoverable before logout. Network failures, timeouts and rate limits retain the command for background retry; an unverified snapshot never permits replay. Session expiry locks retained data, account switches cannot expose another account's copy, and logout requires sync or explicit discard when pending changes remain. Delayed responses cannot write into a later account session.

## Recovery controls

Background reconciliation runs automatically without blocking banners or conflict prompts. Whenever one or more offline edits could not be applied after reconnecting and were recorded in `conflictStash`, `More → Account → Account Data` exposes low-intrusion controls to export those skipped offline changes as JSON or clear them from device storage. Signing out clears all private offline snapshots, pending queues, and stashed conflicts on the device.

## Verification

Browser checks exercise real IndexedDB, the service worker, normal diary editors and production command contracts. Coverage includes offline restart, add/edit/delete, rapid dependent edits, lost responses, storage failure, malformed snapshots, restored generations, session locking and account isolation. Focused UI tests cover cached editors and delayed network responses. Shared projection tests compare local nutrition and settings against canonical server results.

Source provenance remains recorded in `offline-source-manifest.json` and `domain-source-manifest.json`. Physical-device camera, AI recognition quality and notification delivery require separate live checks; browser fixtures do not establish those results.
