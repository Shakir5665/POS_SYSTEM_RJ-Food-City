ALTER TABLE "Sale"
  ADD COLUMN "checkout_idempotency_key" TEXT,
  ADD COLUMN "checkout_payload_hash" TEXT;

ALTER TABLE "Product"
  ADD COLUMN "thumbnail_url" TEXT;
