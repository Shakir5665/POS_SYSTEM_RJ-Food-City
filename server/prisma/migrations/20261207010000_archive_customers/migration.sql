ALTER TABLE "Customer"
ADD COLUMN "archived_at" TIMESTAMPTZ(6);

CREATE INDEX "Customer_archived_at_idx" ON "Customer"("archived_at");

-- Customer deletion must never detach or cascade-delete financial history.
ALTER TABLE "Sale" DROP CONSTRAINT "Sale_customer_id_fkey";
ALTER TABLE "Sale"
ADD CONSTRAINT "Sale_customer_id_fkey"
FOREIGN KEY ("customer_id") REFERENCES "Customer"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CustomerPayment" DROP CONSTRAINT "CustomerPayment_customer_id_fkey";
ALTER TABLE "CustomerPayment"
ADD CONSTRAINT "CustomerPayment_customer_id_fkey"
FOREIGN KEY ("customer_id") REFERENCES "Customer"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SalesReturn" DROP CONSTRAINT "SalesReturn_customer_id_fkey";
ALTER TABLE "SalesReturn"
ADD CONSTRAINT "SalesReturn_customer_id_fkey"
FOREIGN KEY ("customer_id") REFERENCES "Customer"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
