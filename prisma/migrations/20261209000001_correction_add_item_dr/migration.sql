-- T09: a farm's correction request can also ask for a missed item (kind add) or new Daily Report counts (kind dr).
-- Safe on live data: only adds columns and drops NOT NULL; existing requests become kind "qty".
CREATE TYPE "CorrectionKind" AS ENUM ('qty', 'add', 'dr');
ALTER TABLE "CorrectionRequest"
  ADD COLUMN "kind" "CorrectionKind" NOT NULL DEFAULT 'qty',
  ADD COLUMN "itemId" TEXT,
  ADD COLUMN "bags" INTEGER,
  ADD COLUMN "drCounts" JSONB,
  ALTER COLUMN "lineIndex" DROP NOT NULL,
  ALTER COLUMN "requestedQty" DROP NOT NULL;
