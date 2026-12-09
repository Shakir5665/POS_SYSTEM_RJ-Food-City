INSERT INTO "ExpenseCategory" (id, name, description, is_active, created_at, updated_at)
VALUES
  ('f6fa6bc6-1fb7-45d7-9f81-940b67b37d41', 'Rent', 'Store and premises rent', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('87127fa0-e2b7-46df-81b4-9822c6446b1e', 'Utilities', 'Electricity, water, internet, and trash services', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('329ca95c-8460-4372-b314-281fc7b7a234', 'Salaries & Wages', 'Staff compensation and bonuses', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('6c77d6be-1a85-40e6-890c-15d9e1f99f16', 'Maintenance & Repairs', 'Store and equipment servicing', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('e2896d1c-e504-4b10-af13-6028ace94bb3', 'Transport & Logistics', 'Goods delivery, dispatch, and travel', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('2d1908d9-462b-4d07-972a-53a5a97a04fb', 'Packaging & Supplies', 'Bags, receipts, printing, and cleaning supplies', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('96f226d2-e605-4529-9a11-3fbab80e1f34', 'Marketing & Advertising', 'Flyers, promos, and digital advertising', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('306de21c-4767-4802-865b-920b9f36d86b', 'Miscellaneous', 'Other general business operational expenses', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT (name) DO NOTHING;
