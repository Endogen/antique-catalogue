# Catalogue review and verification, 17 December 2026

The review started at `d950cfa` on a clean `main`. It covered the FastAPI and Next.js applications, SQLite migrations, background uploads, archive handling, schema editing, catalogue queries and navigation. All database and upload tests used disposable storage.

## Work log

1. Read the repository instructions, CI configuration, prior reviews and local Next.js guides. Restored the broken interpreter link in the ignored backend virtual environment using the installed Python 3.14.2. The baseline passed 132 backend and 67 frontend tests. The migration tests left six SQLite connections open, which the updated tests now close.
2. Reproduced pending uploads attaching to a different item or collection after deletion. Added SQLite migration 0019 and matching model settings to retire deleted IDs. Exercised deletion, resumption, foreign keys, upgrade, downgrade and re-upgrade in `861f4e7`.
3. Reproduced explicit nulls reaching required database columns, including a misleading duplicate-name error. Shared collection and template field validation and checked that optional values can still be cleared in `75f58e9`.
4. Reproduced missing public results beyond the first page, incorrect empty states, wildcard searches, invalid numeric filters and timestamp mismatches. Applied filters before pagination, escaped literal searches, compared instants across offsets and retained local-time matching for older records in `d0334e6`. Verified the changes against the API and a production frontend build in Chromium.
5. Cancelled a move and reopened the item editor. The prior destination was still selected. Reset it and verified the next edit stays in the source collection in `03c2d2e`.
6. Simulated failed photo commits. Deletion lost the original file and failed uploads left files behind. Shared the write and rollback logic across upload modes, deferred file removal until deletion commits and checked backup round trips for historical filenames in `f60e27a`. Also fixed draft numbering for non-decimal digit symbols, corrected small upload limit messages and reduced four identical JPEG encodes to one for small photos.
7. Verified that schema refreshes discarded unsaved item edits, that choices differing only by case disappeared and that certain metadata names read inherited JavaScript properties. Preserved dirty inputs, shared case-sensitive option handling and validated calendar dates in `6fb9e73`.
8. Reproduced stale field edits renaming replacement fields and old links opening new templates. Extended migration 0019 to cover schema identities in `659f996`. Rechecked existing records and ID allocation across all seven rebuilt tables.
9. Reproduced activity links to collections that had become private and items moved back to draft status. Shared visibility rules with starred lists and linked public items directly to their detail pages in `800e9da`.
10. Pinned typed filter behavior in both views and consolidated the item query code in `76cb5a8`. Item details now fetch photo and star statistics together. Public metadata filtering works on response copies.
11. Ran the full checks below, inspected the final diff and checked SQLite integrity on a fresh migration. Used an isolated matching Playwright browser installation and temporary copies for mutation testing.

## Verification

| Check | Result |
| --- | --- |
| Backend Ruff and pytest with coverage | Passed, 165 tests and 92% statement coverage |
| Frontend ESLint, TypeScript and API usage check | Passed, all 75 API wrappers have callers |
| Vitest | Passed, 74 tests |
| Next.js production build | Passed |
| Playwright with Chromium, disposable SQLite and local SMTP | Passed, 35 tests |
| Alembic upgrade, downgrade, schema comparison and SQLite integrity checks | Passed |
| Mutation testing of the shared photo upload helper | 14 of 14 mutations detected |

The first mutation run exposed a missing assertion for the size-limit error. A 1024-byte limit was displayed as 0MB. The second run detected all mutations after the fix and added assertions. Complexity and duplication reports guided the shared query, field and upload changes. The duplicate candidate count at a threshold of 0.8 fell from 114 to 86. Some candidates are structurally similar operations on different resources. Existing complexity remains in metadata validation, field updates and archive processing. The mutation run covered the shared upload helper only.

## Deployment and limits

Back up SQLite before upgrading and allow working space for table copies. Run `alembic upgrade head` before starting the new backend. Docker Compose already runs this command. Migration 0019 retains current IDs and reserves higher targets found in stored upload sessions and activity history. It cannot reconstruct a deleted ID known only to an offline browser or undo an upload already attached to the wrong record.

No live catalogue was migrated or deployed. Browser checks ran in Chromium, including mobile viewports. The test server logged early stream closures during the mocked admin pagination scenarios. Those assertions passed and no user-facing failure was reproduced. Safari, physical devices and production load were outside this run.
