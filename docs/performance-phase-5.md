# Phase 5 — Database and backend optimization

Branch: `perfrom`. Findings: M10, M14, M18, N08. No automated tests were run and no database migration was applied. Performance gains are expected from the reduced query and index work; no measurements were taken.

## Findings and changes

| Finding | Root cause / before | Implementation / after | Expected benefit |
| --- | --- | --- | --- |
| M10 | A normal authenticated request queried the user, then queried global access state. | `auth.js` now reads the user and global access state in one parameterized SQL statement. Token version, active-user checks, system-paused errors, role checks and the SUPERADMIN bypass remain in place. The state is read on every request; no security-sensitive cache was added. | Removes one database round trip from non-SUPERADMIN authenticated requests while retaining immediate revocation and access-pause visibility. |
| M14 | Inventory history had no declared `(product_id, created_at)` index. | Added the composite index to Prisma and an additive `CREATE INDEX CONCURRENTLY IF NOT EXISTS` migration. The migration contains a single statement so concurrent index creation is not wrapped with other DDL. | Product history filtering and date ordering can use a targeted index as the log table grows. |
| M18 | Generic imports used one savepoint per row and, for UPSERT, one matching-key lookup per row. Multiple jobs could run at once. | Each 50-row INSERT chunk now tries one `createMany` inside a savepoint. If it fails, the transaction rolls back to that savepoint and retries rows individually to preserve successful rows and row-level issues. UPSERT first fetches existing keys once per chunk; all-new chunks with unique keys also use `createMany`. At most one import runs per server process, with a FIFO queue capped at 10 waiting jobs. | Clean inserts replace per-row writes/savepoints with one bulk write per chunk. UPSERT removes up to 50 matching-key lookups per chunk. Serializing migration workers limits their database competition with POS requests. |
| N08 | Several unique fields also declared ordinary B-tree indexes; VariationValue had a single-column index duplicating the leading key of its composite unique index. | Removed the redundant schema declarations and added individual concurrent index-drop migrations. Unique indexes, trigram search indexes and other nonduplicate indexes remain. | Reduces index maintenance on writes without weakening uniqueness or text search. |

## Modified files

- `server/src/middleware/auth.js` and `server/src/services/systemControlService.js`: consolidated request authorization state reads while keeping the existing service fallback for callers without preloaded state.
- `server/src/services/migration/universalExcelImportEngine.js`: chunk transformation, bulk-write attempts, batched UPSERT lookup, row-level fallback and bounded import queue. Historical Sale/Purchase imports still force `is_legacy_import = true`.
- `server/src/controllers/universalMigrationController.js` and `client/src/pages/MigrationPage.jsx`: await queued-job cancellation and show queue status, progress polling and cancellation controls.
- `server/prisma/schema.prisma`: InventoryLog history index and removal of five duplicate B-tree declarations.
- `server/prisma/migrations/20261211000000_add_inventory_log_history_index/` and `server/prisma/migrations/20261211000100_drop_product_barcode_duplicate_index/` through `20261211000500_drop_variation_value_duplicate_index/`: additive concurrent index changes, each in a single-statement migration.

## Architecture and safeguards

Authentication previously used two sequential Prisma reads for ordinary users; it now uses one parameterized join. The response user object retains the same selected fields. Invalid/inactive users and stale token versions are rejected before system-lock errors, as before. SUPERADMIN still bypasses the global access gate. Every request reads current database state.

Import transactions remain bounded to 50 records and retain their existing per-chunk transaction timeout, cancellation checkpoints, progress tracking, legacy-import invariant and error normalization. A failed bulk write is rolled back to a savepoint before row-level fallback, so a bad row does not discard valid rows. The one-worker/10-waiting-job limit is per Node.js process; multiple server processes can each run one import.

The duplicate-index audit compared the Prisma schema with the migration history. Product SKU/barcode, Sale transaction ID and Purchase number retain their unique B-trees and GIN trigram search indexes. VariationValue keeps its `(variation_id, value)` unique index, whose leading column supports the existing variation-only access pattern. The former InventoryLog warehouse index was on a column removed by the single-store migration.

## Remaining risks and required verification

- Live PostgreSQL catalog inspection did not complete: the local Prisma client returned `P6001`. The index audit therefore covers the repository schema and migration history, not the connected database. Before applying migrations, inspect `pg_indexes` in the target database for an equivalent InventoryLog composite index and confirm the named duplicate indexes still match the migration history. The InventoryLog creation is name-idempotent, but an equivalent index with a different name could otherwise be duplicated.
- Apply the concurrent index migrations with Prisma’s direct, unpooled migration connection. Do not wrap these statements in a transaction. The migrations were not applied here.
- Import concurrency is limited within one Node process. A multi-process deployment can still run one job per process. The in-memory queue is lost on process restart; queued jobs cannot resume because their source rows are held in memory.
- A chunk with any constraint failure falls back to individual writes to identify bad rows, so dirty imports still incur per-row work. Verify unique-key races and mixed valid/invalid rows in staging.
- Verify system pause, missing system-control row, inactive user, token revocation and SUPERADMIN access. Compare import counts/issues and final records for INSERT, UPDATE and UPSERT, including cancellation while queued and running. Check POS latency while a large import runs.

## Verification completed

- Prisma schema validation passed.
- Node syntax checks and ESLint passed for changed server files.
- ESLint passed for `MigrationPage.jsx`.
- `git diff --check` passed.
- No automated tests were run, no live database changes were made and no performance benchmark was run.
