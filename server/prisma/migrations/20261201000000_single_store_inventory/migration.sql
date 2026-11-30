BEGIN;

SET LOCAL lock_timeout = '5s';
LOCK TABLE "User", "Sale", "Purchase", "StockAdjustment", "SalesReturn", "PurchaseReturn",
  "Expense", "InventoryLog", "Settings", "LegacyIdMap", "StockTransferItem",
  "StockTransfer", "WarehouseStock", "Warehouse" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "StockTransfer" AS t
    WHERE t.status IN ('DRAFT', 'PENDING', 'IN_TRANSIT')
       OR (t.status = 'COMPLETED' AND (
         t.dispatched_at IS NULL OR t.received_at IS NULL
         OR NOT EXISTS (SELECT 1 FROM "StockTransferItem" WHERE transfer_id = t.id)
       ))
       OR (t.status = 'CANCELLED' AND t.dispatched_at IS NOT NULL)
  ) OR EXISTS (
    SELECT 1 FROM "StockTransferItem" AS i
    JOIN "StockTransfer" AS t ON t.id = i.transfer_id
    WHERE t.status = 'COMPLETED' AND i.received_quantity IS DISTINCT FROM i.base_quantity
  ) THEN
    RAISE EXCEPTION 'Review open or inconsistent stock transfers before applying the single-store migration.';
  END IF;
END $$;

-- Keep original values and identifiers outside the application's Prisma schema.
CREATE SCHEMA nextill_retired_inventory;
REVOKE ALL ON SCHEMA nextill_retired_inventory FROM PUBLIC;

CREATE TABLE nextill_retired_inventory.records (
  source_table text NOT NULL,
  record_id text NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (source_table, record_id)
);
REVOKE ALL ON TABLE nextill_retired_inventory.records FROM PUBLIC;

INSERT INTO nextill_retired_inventory.records (source_table, record_id, record)
SELECT 'Warehouse', id, to_jsonb(w) FROM "Warehouse" AS w
UNION ALL SELECT 'WarehouseStock', id, to_jsonb(ws) FROM "WarehouseStock" AS ws
UNION ALL SELECT 'StockTransfer', id, to_jsonb(t) FROM "StockTransfer" AS t
UNION ALL SELECT 'StockTransferItem', id, to_jsonb(i) FROM "StockTransferItem" AS i
UNION ALL SELECT 'InventoryLog', id, to_jsonb(l) FROM "InventoryLog" AS l
  WHERE change_type IN ('TRANSFER_IN', 'TRANSFER_OUT')
UNION ALL SELECT 'Settings', key, to_jsonb(s) FROM "Settings" AS s
  WHERE key IN ('pos_default_warehouse_id', 'default_warehouse_code')
UNION ALL SELECT 'LegacyIdMap', id, to_jsonb(m) FROM "LegacyIdMap" AS m
  WHERE entity_type = 'Warehouse' OR target_model = 'Warehouse'
UNION ALL
SELECT 'User.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "User" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'Sale.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "Sale" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'Purchase.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "Purchase" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'StockAdjustment.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "StockAdjustment" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'SalesReturn.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "SalesReturn" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'PurchaseReturn.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "PurchaseReturn" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'Expense.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "Expense" WHERE warehouse_id IS NOT NULL
UNION ALL SELECT 'InventoryLog.warehouse_id', id, jsonb_build_object('warehouse_id', warehouse_id)
  FROM "InventoryLog" WHERE warehouse_id IS NOT NULL AND change_type NOT IN ('TRANSFER_IN', 'TRANSFER_OUT');

DELETE FROM "InventoryLog" WHERE change_type IN ('TRANSFER_IN', 'TRANSFER_OUT');
DELETE FROM "Settings" WHERE key IN ('pos_default_warehouse_id', 'default_warehouse_code');
DELETE FROM "LegacyIdMap" WHERE entity_type = 'Warehouse' OR target_model = 'Warehouse';

ALTER TABLE "User" DROP COLUMN warehouse_id;
ALTER TABLE "Sale" DROP COLUMN warehouse_id;
ALTER TABLE "Purchase" DROP COLUMN warehouse_id;
ALTER TABLE "StockAdjustment" DROP COLUMN warehouse_id;
ALTER TABLE "SalesReturn" DROP COLUMN warehouse_id;
ALTER TABLE "PurchaseReturn" DROP COLUMN warehouse_id;
ALTER TABLE "Expense" DROP COLUMN warehouse_id;
ALTER TABLE "InventoryLog" DROP COLUMN warehouse_id;

DROP TABLE "StockTransferItem", "StockTransfer", "WarehouseStock", "Warehouse";
DROP TYPE "TransferStatus";

ALTER TYPE "InventoryChangeType" RENAME TO "InventoryChangeType_old";
CREATE TYPE "InventoryChangeType" AS ENUM ('SALE', 'RESTOCK', 'ADJUSTMENT', 'RETURN');
ALTER TABLE "InventoryLog"
  ALTER COLUMN change_type TYPE "InventoryChangeType" USING change_type::text::"InventoryChangeType";
DROP TYPE "InventoryChangeType_old";

COMMIT;
