-- Accelerate the case-insensitive substring filters used by the search screens.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "Product_search_trgm_idx" ON "Product" USING GIN ("sku" gin_trgm_ops, "name" gin_trgm_ops, "barcode" gin_trgm_ops);
CREATE INDEX "Customer_search_trgm_idx" ON "Customer" USING GIN ("name" gin_trgm_ops, "phone" gin_trgm_ops, "email" gin_trgm_ops);
CREATE INDEX "Supplier_search_trgm_idx" ON "Supplier" USING GIN ("name" gin_trgm_ops, "phone" gin_trgm_ops, "email" gin_trgm_ops, "contact_person" gin_trgm_ops);
CREATE INDEX "Sale_search_trgm_idx" ON "Sale" USING GIN ("transaction_id" gin_trgm_ops);
CREATE INDEX "Purchase_search_trgm_idx" ON "Purchase" USING GIN ("purchase_number" gin_trgm_ops);
CREATE INDEX "SalesReturn_search_trgm_idx" ON "SalesReturn" USING GIN ("return_number" gin_trgm_ops, "reason" gin_trgm_ops);
CREATE INDEX "PurchaseReturn_search_trgm_idx" ON "PurchaseReturn" USING GIN ("return_number" gin_trgm_ops, "reason" gin_trgm_ops);
CREATE INDEX "User_search_trgm_idx" ON "User" USING GIN ("full_name" gin_trgm_ops, "username" gin_trgm_ops);
CREATE INDEX "StockAdjustment_search_trgm_idx" ON "StockAdjustment" USING GIN ("adjustment_number" gin_trgm_ops, "reason" gin_trgm_ops, "notes" gin_trgm_ops);
CREATE INDEX "Expense_search_trgm_idx" ON "Expense" USING GIN ("payee" gin_trgm_ops, "reference" gin_trgm_ops, "notes" gin_trgm_ops);
CREATE INDEX "BusinessAsset_search_trgm_idx" ON "BusinessAsset" USING GIN ("name" gin_trgm_ops, "asset_code" gin_trgm_ops, "location" gin_trgm_ops);
CREATE INDEX "Category_search_trgm_idx" ON "Category" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Brand_search_trgm_idx" ON "Brand" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Variation_search_trgm_idx" ON "Variation" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Sale_customer_id_idx" ON "Sale" ("customer_id");
CREATE INDEX "Sale_user_id_idx" ON "Sale" ("user_id");
CREATE INDEX "Product_category_id_idx" ON "Product" ("category_id");
