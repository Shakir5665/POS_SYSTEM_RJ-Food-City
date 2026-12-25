-- Keep customer email addresses optional while enforcing uniqueness without case differences.
CREATE UNIQUE INDEX "Customer_email_lower_key"
ON "Customer" (LOWER("email"))
WHERE "email" IS NOT NULL;
