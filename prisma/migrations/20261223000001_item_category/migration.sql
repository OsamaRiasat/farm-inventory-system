-- T17: categories the Admin created, so one can exist before any item uses it.
-- Categories already on items are not copied: the list is this table plus the items' own categories.
CREATE TABLE "ItemCategory" (
    "name" TEXT NOT NULL,

    CONSTRAINT "ItemCategory_pkey" PRIMARY KEY ("name")
);

-- "Feed" and "feed" are the same category (hand-written: Prisma has no expression indexes).
CREATE UNIQUE INDEX "ItemCategory_name_lower_key" ON "ItemCategory" (lower("name"));
