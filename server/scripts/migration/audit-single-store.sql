-- Run against a backup restored to the schema immediately preceding the removal.
BEGIN READ ONLY;

WITH allocations AS (
  SELECT product_id, COUNT(*) AS allocation_count, SUM(quantity) AS allocated_quantity,
    COUNT(*) FILTER (WHERE quantity < 0) AS negative_allocations
  FROM "WarehouseStock"
  GROUP BY product_id
)
SELECT p.sku, p.id AS product_id, p.base_unit, p.quantity AS global_quantity,
  a.allocated_quantity, COALESCE(a.allocation_count, 0) AS allocation_count,
  COALESCE(a.negative_allocations, 0) AS negative_allocations,
  p.quantity - COALESCE(a.allocated_quantity, 0) AS global_minus_allocated
FROM "Product" p
LEFT JOIN allocations a ON a.product_id = p.id
WHERE p.quantity < 0 OR p.quantity <> COALESCE(a.allocated_quantity, 0)
  OR a.product_id IS NULL OR a.negative_allocations > 0
ORDER BY p.sku;

SELECT t.id, t.transfer_number, t.status, t.source_warehouse_id, t.destination_warehouse_id,
  t.dispatched_at, t.received_at, i.product_id, i.product_sku,
  p.base_unit, i.base_quantity AS planned_quantity, i.received_quantity,
  CASE WHEN t.dispatched_at IS NOT NULL AND t.received_at IS NULL
       THEN i.base_quantity - COALESCE(i.received_quantity, 0) END AS in_transit_quantity
FROM "StockTransfer" t
LEFT JOIN "StockTransferItem" i ON i.transfer_id = t.id
LEFT JOIN "Product" p ON p.id = i.product_id
WHERE t.status IN ('DRAFT', 'PENDING', 'IN_TRANSIT') OR i.id IS NULL
   OR (t.status = 'COMPLETED' AND (
     i.received_quantity IS DISTINCT FROM i.base_quantity OR t.dispatched_at IS NULL OR t.received_at IS NULL))
   OR (t.status = 'CANCELLED' AND t.dispatched_at IS NOT NULL)
ORDER BY t.transfer_number, i.product_sku;

WITH expected AS (
  SELECT t.transfer_number, i.product_id, t.source_warehouse_id AS warehouse_id,
    'TRANSFER_OUT' AS direction, -SUM(i.base_quantity) AS quantity
  FROM "StockTransfer" t JOIN "StockTransferItem" i ON i.transfer_id = t.id
  WHERE t.dispatched_at IS NOT NULL AND t.status IN ('IN_TRANSIT', 'COMPLETED')
  GROUP BY t.transfer_number, i.product_id, t.source_warehouse_id
  UNION ALL
  SELECT t.transfer_number, i.product_id, t.destination_warehouse_id,
    'TRANSFER_IN', SUM(i.received_quantity)
  FROM "StockTransfer" t JOIN "StockTransferItem" i ON i.transfer_id = t.id
  WHERE t.status = 'COMPLETED'
  GROUP BY t.transfer_number, i.product_id, t.destination_warehouse_id
), logged AS (
  SELECT CASE WHEN notes LIKE 'Transfer %' THEN split_part(notes, ' ', 2) END AS transfer_number,
    product_id, warehouse_id, change_type::text AS direction, SUM(quantity_change) AS quantity
  FROM "InventoryLog"
  WHERE change_type IN ('TRANSFER_IN', 'TRANSFER_OUT')
  GROUP BY 1, 2, 3, 4
)
SELECT COALESCE(e.transfer_number, l.transfer_number) AS transfer_number,
  COALESCE(e.product_id, l.product_id) AS product_id,
  COALESCE(e.warehouse_id, l.warehouse_id) AS warehouse_id,
  COALESCE(e.direction, l.direction) AS direction,
  e.quantity AS expected_quantity, l.quantity AS logged_quantity
FROM expected e FULL JOIN logged l USING (transfer_number, product_id, warehouse_id, direction)
WHERE e.direction IS NULL OR l.direction IS NULL OR e.quantity IS DISTINCT FROM l.quantity
ORDER BY transfer_number, product_id, direction;

SELECT id, product_id, warehouse_id, created_at, change_type,
  previous_quantity, quantity_change, new_quantity
FROM "InventoryLog"
WHERE previous_quantity + quantity_change <> new_quantity
  OR (change_type IN ('TRANSFER_IN', 'TRANSFER_OUT') AND warehouse_id IS NULL)
ORDER BY created_at, id;

COMMIT;
