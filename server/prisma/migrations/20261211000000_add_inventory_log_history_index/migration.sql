CREATE INDEX CONCURRENTLY IF NOT EXISTS "InventoryLog_product_id_created_at_idx"
  ON "InventoryLog" ("product_id", "created_at");
