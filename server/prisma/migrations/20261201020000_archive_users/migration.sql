ALTER TABLE "User"
ADD COLUMN "archived_at" TIMESTAMP(3),
ADD COLUMN "archived_was_active" BOOLEAN;
