BEGIN;

-- Keep the initial backfill and trigger installation consistent with concurrent writers.
-- Reads continue; writes to these four tables wait until this transaction commits.
LOCK TABLE "Sale", "SalesReturn", "Purchase", "PurchaseReturn" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "DashboardFinancialSummary" (
    "business_date" DATE NOT NULL,
    "shard" SMALLINT NOT NULL,
    "gross_sales" DECIMAL(24,2) NOT NULL DEFAULT 0,
    "sales_returns" DECIMAL(24,2) NOT NULL DEFAULT 0,
    "gross_purchases" DECIMAL(24,2) NOT NULL DEFAULT 0,
    "purchase_returns" DECIMAL(24,2) NOT NULL DEFAULT 0,
    CONSTRAINT "DashboardFinancialSummary_pkey" PRIMARY KEY ("business_date", "shard"),
    CONSTRAINT "DashboardFinancialSummary_shard_check" CHECK ("shard" >= 0 AND "shard" < 32)
);

CREATE FUNCTION "apply_dashboard_financial_delta"(
    p_business_date DATE,
    p_shard SMALLINT,
    p_gross_sales NUMERIC,
    p_sales_returns NUMERIC,
    p_gross_purchases NUMERIC,
    p_purchase_returns NUMERIC
) RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    IF p_business_date IS NULL OR p_business_date < DATE '2000-01-01' THEN
        RETURN;
    END IF;
    IF p_gross_sales = 0 AND p_sales_returns = 0 AND p_gross_purchases = 0 AND p_purchase_returns = 0 THEN
        RETURN;
    END IF;

    INSERT INTO "DashboardFinancialSummary" (
        "business_date", "shard", "gross_sales", "sales_returns", "gross_purchases", "purchase_returns"
    ) VALUES (
        p_business_date, p_shard, p_gross_sales, p_sales_returns, p_gross_purchases, p_purchase_returns
    )
    ON CONFLICT ("business_date", "shard") DO UPDATE SET
        "gross_sales" = "DashboardFinancialSummary"."gross_sales" + EXCLUDED."gross_sales",
        "sales_returns" = "DashboardFinancialSummary"."sales_returns" + EXCLUDED."sales_returns",
        "gross_purchases" = "DashboardFinancialSummary"."gross_purchases" + EXCLUDED."gross_purchases",
        "purchase_returns" = "DashboardFinancialSummary"."purchase_returns" + EXCLUDED."purchase_returns";
END;
$$;

CREATE FUNCTION "apply_dashboard_financial_row"(
    p_table_name TEXT,
    p_row JSONB,
    p_multiplier NUMERIC
) RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_business_date DATE;
    v_record_id TEXT;
    v_shard SMALLINT;
    v_gross_sales NUMERIC := 0;
    v_sales_returns NUMERIC := 0;
    v_gross_purchases NUMERIC := 0;
    v_purchase_returns NUMERIC := 0;
BEGIN
    IF p_row IS NULL THEN
        RETURN;
    END IF;

    v_record_id := p_row->>'id';
    v_shard := (get_byte(decode(md5(v_record_id), 'hex'), 0) % 32)::SMALLINT;

    CASE p_table_name
        WHEN 'Sale' THEN
            v_business_date := (COALESCE((p_row->>'sale_date')::TIMESTAMP, (p_row->>'created_at')::TIMESTAMP) + INTERVAL '5 hours 30 minutes')::DATE;
            IF p_row->>'payment_status' <> 'REFUNDED' THEN
                v_gross_sales := COALESCE((p_row->>'total_amount')::NUMERIC, 0) * p_multiplier;
            END IF;
        WHEN 'SalesReturn' THEN
            v_business_date := ((p_row->>'return_date')::TIMESTAMP + INTERVAL '5 hours 30 minutes')::DATE;
            IF p_row->>'refund_status' = 'COMPLETED' THEN
                v_sales_returns := COALESCE((p_row->>'refund_amount')::NUMERIC, 0) * p_multiplier;
            END IF;
        WHEN 'Purchase' THEN
            v_business_date := (COALESCE((p_row->>'purchase_date')::TIMESTAMP, (p_row->>'created_at')::TIMESTAMP) + INTERVAL '5 hours 30 minutes')::DATE;
            IF p_row->>'status' <> 'CANCELLED' THEN
                v_gross_purchases := COALESCE((p_row->>'total_amount')::NUMERIC, 0) * p_multiplier;
            END IF;
        WHEN 'PurchaseReturn' THEN
            v_business_date := ((p_row->>'return_date')::TIMESTAMP + INTERVAL '5 hours 30 minutes')::DATE;
            v_purchase_returns := COALESCE((p_row->>'total_amount')::NUMERIC, 0) * p_multiplier;
        ELSE
            RAISE EXCEPTION 'Unsupported dashboard summary source: %', p_table_name;
    END CASE;

    PERFORM "apply_dashboard_financial_delta"(
        v_business_date, v_shard, v_gross_sales, v_sales_returns, v_gross_purchases, v_purchase_returns
    );
END;
$$;

CREATE FUNCTION "maintain_dashboard_financial_summary"() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM "apply_dashboard_financial_row"(TG_TABLE_NAME, to_jsonb(NEW), 1);
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM "apply_dashboard_financial_row"(TG_TABLE_NAME, to_jsonb(OLD), -1);
    ELSE
        PERFORM "apply_dashboard_financial_row"(TG_TABLE_NAME, to_jsonb(OLD), -1);
        PERFORM "apply_dashboard_financial_row"(TG_TABLE_NAME, to_jsonb(NEW), 1);
    END IF;
    RETURN NULL;
END;
$$;

INSERT INTO "DashboardFinancialSummary" ("business_date", "shard", "gross_sales")
SELECT business_date, shard, SUM(total_amount)
FROM (
    SELECT (COALESCE(s.sale_date, s.created_at) + INTERVAL '5 hours 30 minutes')::DATE AS business_date,
        (get_byte(decode(md5(s.id), 'hex'), 0) % 32)::SMALLINT AS shard, s.total_amount
    FROM "Sale" s
    WHERE s.payment_status <> 'REFUNDED'
      AND (COALESCE(s.sale_date, s.created_at) + INTERVAL '5 hours 30 minutes')::DATE >= DATE '2000-01-01'
) sales
GROUP BY business_date, shard;

INSERT INTO "DashboardFinancialSummary" ("business_date", "shard", "sales_returns")
SELECT business_date, shard, SUM(refund_amount)
FROM (
    SELECT (r.return_date + INTERVAL '5 hours 30 minutes')::DATE AS business_date,
        (get_byte(decode(md5(r.id), 'hex'), 0) % 32)::SMALLINT AS shard, r.refund_amount
    FROM "SalesReturn" r
    WHERE r.refund_status = 'COMPLETED'
      AND (r.return_date + INTERVAL '5 hours 30 minutes')::DATE >= DATE '2000-01-01'
) sales_returns
GROUP BY business_date, shard
ON CONFLICT ("business_date", "shard") DO UPDATE SET
    "sales_returns" = "DashboardFinancialSummary"."sales_returns" + EXCLUDED."sales_returns";

INSERT INTO "DashboardFinancialSummary" ("business_date", "shard", "gross_purchases")
SELECT business_date, shard, SUM(total_amount)
FROM (
    SELECT (COALESCE(p.purchase_date, p.created_at) + INTERVAL '5 hours 30 minutes')::DATE AS business_date,
        (get_byte(decode(md5(p.id), 'hex'), 0) % 32)::SMALLINT AS shard, p.total_amount
    FROM "Purchase" p
    WHERE p.status <> 'CANCELLED'
      AND (COALESCE(p.purchase_date, p.created_at) + INTERVAL '5 hours 30 minutes')::DATE >= DATE '2000-01-01'
) purchases
GROUP BY business_date, shard
ON CONFLICT ("business_date", "shard") DO UPDATE SET
    "gross_purchases" = "DashboardFinancialSummary"."gross_purchases" + EXCLUDED."gross_purchases";

INSERT INTO "DashboardFinancialSummary" ("business_date", "shard", "purchase_returns")
SELECT business_date, shard, SUM(total_amount)
FROM (
    SELECT (r.return_date + INTERVAL '5 hours 30 minutes')::DATE AS business_date,
        (get_byte(decode(md5(r.id), 'hex'), 0) % 32)::SMALLINT AS shard, r.total_amount
    FROM "PurchaseReturn" r
    WHERE (r.return_date + INTERVAL '5 hours 30 minutes')::DATE >= DATE '2000-01-01'
) purchase_returns
GROUP BY business_date, shard
ON CONFLICT ("business_date", "shard") DO UPDATE SET
    "purchase_returns" = "DashboardFinancialSummary"."purchase_returns" + EXCLUDED."purchase_returns";

CREATE TRIGGER "Sale_dashboard_financial_summary_ins_del"
AFTER INSERT OR DELETE ON "Sale"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "Sale_dashboard_financial_summary_update"
AFTER UPDATE OF total_amount, payment_status, sale_date, created_at ON "Sale"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "SalesReturn_dashboard_financial_summary_ins_del"
AFTER INSERT OR DELETE ON "SalesReturn"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "SalesReturn_dashboard_financial_summary_update"
AFTER UPDATE OF refund_amount, refund_status, return_date ON "SalesReturn"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "Purchase_dashboard_financial_summary_ins_del"
AFTER INSERT OR DELETE ON "Purchase"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "Purchase_dashboard_financial_summary_update"
AFTER UPDATE OF total_amount, status, purchase_date, created_at ON "Purchase"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "PurchaseReturn_dashboard_financial_summary_ins_del"
AFTER INSERT OR DELETE ON "PurchaseReturn"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();
CREATE TRIGGER "PurchaseReturn_dashboard_financial_summary_update"
AFTER UPDATE OF total_amount, return_date ON "PurchaseReturn"
FOR EACH ROW EXECUTE FUNCTION "maintain_dashboard_financial_summary"();

COMMIT;
