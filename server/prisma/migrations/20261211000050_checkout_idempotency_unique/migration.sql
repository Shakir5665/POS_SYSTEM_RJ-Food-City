CREATE UNIQUE INDEX CONCURRENTLY "Sale_checkout_idempotency_key_key"
  ON "Sale"("checkout_idempotency_key");
