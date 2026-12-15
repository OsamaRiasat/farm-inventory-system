-- SIS: a line may add its qty to stock instead of issuing it (per-line "+ Add" toggle). Old lines stay issued.
ALTER TABLE "SlipLine" ADD COLUMN "addToStock" BOOLEAN NOT NULL DEFAULT false;
