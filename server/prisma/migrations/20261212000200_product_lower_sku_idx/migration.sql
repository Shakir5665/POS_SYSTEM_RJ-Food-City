CREATE INDEX CONCURRENTLY IF NOT EXISTS "Product_lower_sku_idx" ON "Product"(lower("sku"));
