-- Replace the two-step OLD/NEW row handling with grouped deltas. Same-day
-- updates touch the summary row once, and moved records lock keys in stable order.
CREATE OR REPLACE FUNCTION "dashboard_financial_row_delta"(
    p_table_name TEXT,
    p_row JSONB,
    p_multiplier NUMERIC
) RETURNS TABLE (
    business_date DATE,
    shard SMALLINT,
    gross_sales NUMERIC,
    sales_returns NUMERIC,
    gross_purchases NUMERIC,
    purchase_returns NUMERIC
)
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

    RETURN QUERY SELECT v_business_date, v_shard, v_gross_sales, v_sales_returns,
                        v_gross_purchases, v_purchase_returns;
END;
$$;

CREATE OR REPLACE FUNCTION "maintain_dashboard_financial_summary"() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_delta RECORD;
BEGIN
    IF TG_OP = 'INSERT' THEN
        FOR v_delta IN
            SELECT * FROM "dashboard_financial_row_delta"(TG_TABLE_NAME, to_jsonb(NEW), 1)
            ORDER BY business_date, shard
        LOOP
            PERFORM "apply_dashboard_financial_delta"(
                v_delta.business_date, v_delta.shard, v_delta.gross_sales,
                v_delta.sales_returns, v_delta.gross_purchases, v_delta.purchase_returns
            );
        END LOOP;
    ELSIF TG_OP = 'DELETE' THEN
        FOR v_delta IN
            SELECT * FROM "dashboard_financial_row_delta"(TG_TABLE_NAME, to_jsonb(OLD), -1)
            ORDER BY business_date, shard
        LOOP
            PERFORM "apply_dashboard_financial_delta"(
                v_delta.business_date, v_delta.shard, v_delta.gross_sales,
                v_delta.sales_returns, v_delta.gross_purchases, v_delta.purchase_returns
            );
        END LOOP;
    ELSE
        FOR v_delta IN
            SELECT d.business_date, d.shard,
                   SUM(d.gross_sales) AS gross_sales,
                   SUM(d.sales_returns) AS sales_returns,
                   SUM(d.gross_purchases) AS gross_purchases,
                   SUM(d.purchase_returns) AS purchase_returns
            FROM (
                SELECT * FROM "dashboard_financial_row_delta"(TG_TABLE_NAME, to_jsonb(OLD), -1)
                UNION ALL
                SELECT * FROM "dashboard_financial_row_delta"(TG_TABLE_NAME, to_jsonb(NEW), 1)
            ) AS d
            GROUP BY d.business_date, d.shard
            HAVING SUM(d.gross_sales) <> 0
                OR SUM(d.sales_returns) <> 0
                OR SUM(d.gross_purchases) <> 0
                OR SUM(d.purchase_returns) <> 0
            ORDER BY d.business_date, d.shard
        LOOP
            PERFORM "apply_dashboard_financial_delta"(
                v_delta.business_date, v_delta.shard, v_delta.gross_sales,
                v_delta.sales_returns, v_delta.gross_purchases, v_delta.purchase_returns
            );
        END LOOP;
    END IF;
    RETURN NULL;
END;
$$;
