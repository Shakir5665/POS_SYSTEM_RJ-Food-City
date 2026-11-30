# Single-store database cutover

`Product.quantity` remains the store-wide stock balance in the product’s base unit. The removal migration archives retired records and location assignments in `nextill_retired_inventory.records` and removes the corresponding objects from the application’s `public` schema. It leaves product quantities and retained transaction data intact. The archive contains original IDs and values and is outside the generic Excel import and business-data reset paths.

## Before deploying

1. Check the target’s `_prisma_migrations` against the repository history through `20261130165121_raja_food_city`. Compare the actual schema with that migration’s schema on a restored copy. For an installation created with `db push` or missing migration history, determine which migrations are already reflected in the schema and data before marking any as applied. The historical migrations also contain unrelated features and data changes.
2. Take a fresh PostgreSQL backup and verify a restore in an isolated database. Save the exact stock balance, low-stock threshold and valuation by SKU, the financial totals, and retained row counts for comparison.
3. Run the read-only [inventory audit](../server/scripts/migration/audit-single-store.sql) on the restored copy. Review open transfers, dispatch and receipt discrepancies, negative or missing allocations, and log differences. Keep the audit output with the backup. Obtain separate approval for any physical stock correction. Use the global balance as the migration input.
4. Pause application writes and verify the audit against the cutover backup. Deploy the new application and the forward migration together. Render runs migration deployment during the build, so complete these steps before triggering the connected deployment. The migration aborts if it finds unresolved transfers or cannot acquire its locks promptly.
5. Match archive counts and original IDs to the backup. Compare the retained record counts, exact product balances, and consolidated financial totals. Smoke-test checkout, stock adjustments, reports and import preview before reopening writes.

## Rollback during the write pause

Restore the cutover backup to a separate database and reconnect the previous application release to the restored database. Verify totals and checkout before reopening writes. If the new release has already accepted writes, include those writes in a reviewed recovery procedure before changing the database connection.
