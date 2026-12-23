-- T16: optional class per IGP / OGP / SIS line (Permanent / Discarded / Temporary). Old lines stay without one.
CREATE TYPE "ItemClass" AS ENUM ('permanent', 'discarded', 'temporary');
ALTER TABLE "SlipLine" ADD COLUMN "itemClass" "ItemClass";
ALTER TABLE "CorrectionRequest" ADD COLUMN "itemClass" "ItemClass";
