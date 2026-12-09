CREATE INDEX CONCURRENTLY IF NOT EXISTS "Product_lower_barcode_idx" ON "Product"(lower("barcode")) WHERE "barcode" IS NOT NULL;
