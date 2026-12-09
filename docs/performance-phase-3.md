# Phase 3 — Billing engine optimization

Branch: `perfrom`. Findings: C01, C02, C05, M15, N07. No automated tests were run. No measured performance improvement is claimed.

## Changes by finding

| Finding | Root cause / before | Implementation / after | Expected benefit |
| --- | --- | --- | --- |
| C01 | Sale creation performed stock decrement, stock read and log insert for every sale line. | Sale lines are aggregated per product. Product rows are locked in sorted order, conditionally decremented together with one `UPDATE ... RETURNING`, then one bulk insert records a detailed log per sale line with exact sequential before/after quantities. | Replaces three per-line operations with three set-based operations per sale; concurrent stock deductions remain conditional and transaction atomic. |
| C02 | Every sale fetched all transaction IDs for the day and calculated the next number in JavaScript; concurrent tills could race. | Additive `DailyTransactionCounter` table allocates numbers by an atomic row update. The first allocation for a date initializes from the maximum existing numeric suffix. | Later allocations avoid reading historical IDs; concurrent allocators serialize on the daily counter. Existing `TXN-YYYYMMDD-NNNN` format and continuation after deleted sales are preserved. Failed sale attempts may leave harmless sequence gaps. |
| C05 | Checkout awaited a full first-page product list refresh after sale success or uncertain failure and replaced the accumulated catalog. | Mark only products in the submitted cart stale and refresh those products in the background. Existing cache entries and unrelated discovered products remain. | Checkout response is no longer held open for a catalog fetch; fewer product rows are transferred and merged. |
| M15 | Sale edits fetched products per line and changed inventory/read balances/inserted logs in loops. Sales returns and purchase returns also issued per-line stock and log operations. | Sale edits reuse included products and fetch new products in one query. Inventory deltas are grouped by product, product locks are ordered, one conditional batch update applies them, and audit rows are bulk inserted per line. Returns follow the same batch update/log pattern. Purchase returns aggregate checks by product, preventing duplicate return lines from passing separate checks against the same stock. | Removes per-line product lookup and inventory round trips while preserving detailed inventory audit records, return eligibility, and atomicity. |
| N07 | The API had no general request deadline; some requests could wait indefinitely. | Axios now defaults to 15 seconds, picker calls keep their explicit 5-second limits, and sale creation has a 60-second limit to cover the 30-second server transaction plus response loading. No automatic retry was added for billing. | Bounds waiting on ordinary requests while giving the sale transaction a longer operation-specific window. Timeout results for billing remain uncertain and require checking Sales before accepting another payment. |

## Modified files

- `server/src/services/salesService.js`: conditional bulk stock changes, sale edit lookup and inventory batching.
- `server/src/services/salesReturnService.js`, `server/src/services/purchaseReturnService.js`: ordered row locks, grouped stock changes and bulk per-line audit logs.
- `server/src/utils/generateTransactionId.js`: atomic daily sequence allocation.
- `server/prisma/schema.prisma`, `server/prisma/migrations/20261209000000_daily_transaction_counter/migration.sql`: additive persistent counter model and table.
- `client/src/utils/posCatalog.js`, `client/src/pages/POSPage.jsx`: targeted asynchronous post-sale refresh.
- `client/src/services/api.js`, `client/src/services/sales.js`: request deadlines.

## Safeguards and remaining risks

All sale stock writes remain within the existing database transaction. Product locks are ordered before batch inventory writes; sale and return parent locks remain. Sale deductions and purchase-return deductions include stock availability predicates in the update itself, and failures roll back sale headers, items, payments and logs. Log entries retain the existing change type, units, user, notes and one row per item. Decimal quantities remain Prisma Decimal values through SQL parameters and logs.

The new counter migration must be applied before deploying code that uses it. The counter is initialized from existing IDs once per date; deploy multiple application versions together so they all allocate through the counter. If another writer creates `TXN-...` IDs outside this helper, its ID may not be reflected after that day's counter is initialized. Unique transaction IDs remain enforced by the existing database constraint.

Individual SaleItem row updates/inserts during sale editing and the final sale read still scale with line count. This phase batches inventory and product lookups but does not make every billing operation constant-time. API timeout values may need tuning against real database and payment-provider latency. No timing benchmark or live concurrency run was performed.

## Verification completed

- Prisma schema validation passed.
- Client production compilation passed.
- Node syntax checks passed for changed billing and return services.
- `git diff --check` passed.
- No automated tests were executed and no database migration was applied in this workspace.

## Required subsequent verification

1. Apply the additive migration in a staging database; verify counter initialization against existing transaction IDs, including gaps/deleted sales, nonnumeric legacy IDs, rollover dates and two concurrent first allocations. Confirm format and unique IDs under concurrent tills.
2. Compare sale balances, quantities and logs for duplicate product lines, fractional UOM quantities, exact-zero stock, insufficient stock and simultaneous sales. Verify rollback leaves no partial sale/payment/log records.
3. Edit sales with additions, increases, decreases and removed lines; include same-product lines with mixed increases/restores and existing returns. Compare product balances and every audit row's before/after sequence.
4. Process sale and purchase returns with multiple lines for the same product, mixed UOMs, concurrent returns, insufficient purchase-return stock and cancelled/idempotent requests. Verify lock ordering, eligibility, balances and logs.
5. Check successful and uncertain checkout responses: the payment handler should finish without waiting for product refresh, and only submitted product IDs should be refreshed. Verify a timeout never causes automatic duplicate billing and follow the existing uncertainty message's reconciliation process.
6. Measure query counts and database duration for 1-, 10- and 50-line sales, edits and returns; measure concurrent cashier contention and API timeout behavior before making performance claims.
