CREATE TABLE "DailyTransactionCounter" (
    "date_key" VARCHAR(8) NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DailyTransactionCounter_pkey" PRIMARY KEY ("date_key")
);
