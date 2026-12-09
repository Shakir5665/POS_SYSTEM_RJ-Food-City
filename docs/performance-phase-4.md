# Phase 4 — Dashboard and reports optimization

Branch: `perfrom`. Findings: C06, M11, M12, M16, M17, N06. No automated tests were run, no database migration was applied, and no measured performance improvement is claimed.

## Changes by finding

| Finding | Root cause / before | Implementation / after | Expected benefit |
| --- | --- | --- | --- |
| C06 | One dashboard refresh issued eight HTTP requests. The 10-second timer, visibility events and sale events could overlap. | One `/reports/dashboard` request returns the requested summary, charts and inventory sections. A pending-section set serializes and coalesces refreshes. Inventory events refresh inventory; sales events refresh all affected sections, including stock. | A full refresh uses one API request instead of eight. Bursts do not start parallel dashboard requests. |
| M11 | All-time sales and purchases were re-aggregated from transaction tables on every refresh: three sales aggregates and two purchase aggregates. | Add an additive, 32-shard-per-business-day financial summary. Insert, relevant update and delete triggers keep gross sales, completed sales returns, non-cancelled purchases and purchase returns in sync in the same database transaction. Existing records are backfilled once. The dashboard reads the daily summary with one numeric SQL aggregation. | Dashboard reads scale with summary days rather than all historical transaction rows. Trigger updates are transactionally consistent; no TTL or process-local cache can return stale financial totals. |
| M12 | `getSalesByDay()` transferred every matching sale to Node and grouped it there. | PostgreSQL groups by the GMT+05:30 business date, sums numeric amounts and counts transactions. | Matching sale rows stay in PostgreSQL; only one row per day is returned. |
| M16 | Each expense-category read performed eight sequential upserts before the select. | Category reads now run only `findMany`. An additive migration inserts missing defaults; the controlled seed path uses the same category names and skips duplicates. | Removes eight database writes and their round trips from every category read. |
| M17 | Return reports loaded every matching header and item relationship before calculating totals. The low-stock endpoint returned the full result set. | Return totals and grouped metrics come from one PostgreSQL CTE query; the report loads only 20 detail rows per page and no item relations. An explicit `export_all=true` request supplies full CSV data. Low-stock search and list endpoints now return bounded pages plus a SQL count. | Routine report reads have bounded detail payloads; grouped totals stay in the database. Low-stock screens and their count cards do not load every product. |
| N06 | The dashboard requested quantity-ranked top 5 and top 10 lists for the same dates. | One top-10 quantity query supplies both lists; the top 5 is sliced locally. | Removes the duplicate top-products request and aggregation. |

## Modified files

- `client/src/pages/DashboardPage.jsx`: unified dashboard loading, coalesced refreshes and event-specific refresh sections.
- `client/src/pages/InventoryPage.jsx`: low-stock paging and count metadata.
- `client/src/pages/ReportsPage.jsx`: return-report paging and explicit full-data CSV requests.
- `server/src/controllers/reportController.js`, `server/src/controllers/inventoryController.js`: dashboard sections and pagination parameters.
- `server/src/services/reportService.js`: daily sales SQL grouping, return report aggregation/paging, dashboard aggregation and section composition.
- `server/src/services/inventoryService.js`: bounded low-stock query and count.
- `server/src/services/financeService.js`: read-only category listing.
- `server/prisma/schema.prisma`: daily financial summary model.
- `server/prisma/seed.js`: idempotent default expense categories.
- `server/prisma/migrations/20261209010000_seed_default_expense_categories/migration.sql`: additive, conflict-safe default category rows.
- `server/prisma/migrations/20261210000000_dashboard_financial_summary/migration.sql`: summary table, historical backfill and transaction triggers.

## Architecture and safeguards

The all-time summary stores only the figures displayed by the dashboard. It uses PostgreSQL `NUMERIC` values and the same 2000 start date, refund status, cancelled-purchase rule and GMT+05:30 business-date boundaries as the prior dashboard calculations. Triggers reverse the old contribution and apply the new contribution for edits, status changes and date changes. Inserts, deletes, returns and normal historical imports also update the summary within their transaction. Thirty-two stable ID shards per day spread concurrent writes across summary rows.

Return report totals, grouped reasons/statuses/days and item quantities use SQL aggregates; detail rows are ordered by return date and ID for stable page boundaries. Full export remains an explicit request and excludes the item relationships the CSV does not use. Low-stock dashboard lists were already limited to 20; the inventory low-stock endpoint is now paginated as well.

## Remaining risks and required verification

- The financial-summary migration takes a write-blocking lock on sales, returns and purchases while it backfills existing rows and installs triggers. Apply it in staging first, measure the backfill duration, then schedule production during a low-traffic window. The migration was not applied here.
- Each relevant financial header write now performs a summary-row upsert. The daily shards reduce lock concentration, but cashier write latency and bulk-import throughput still need measurement under concurrent load.
- Verify the historical backfill against independent `NUMERIC` aggregates. Exercise insert, edit, cancellation/refund, delete, date changes, nullable dates, historical imports and Colombo midnight boundaries before deployment.
- Verify return-report totals and page contents against the previous report, and confirm `export_all=true` exports every row. Full export is intentionally unbounded when requested; very large exports may need a streamed CSV endpoint later.
- Confirm low-stock search, page changes, total count and inventory statistics with large product catalogs.
- The client production build emits Vite's existing warning that the main JavaScript chunk exceeds 500 kB; bundle splitting belongs to Phase 6.

## Verification completed

- Client production build passed; the existing large-chunk warning remains.
- ESLint passed for the three changed client pages.
- Node syntax checks passed for changed server JavaScript files.
- Prisma schema validation passed.
- `git diff --check` passed.
- No automated tests were executed, and no database migration was run.

Before deployment, run the required staging checks and measure dashboard query counts/read duration, trigger write overhead, migration duration and concurrent cashier latency. No benchmark was performed for this phase.
