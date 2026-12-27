-- When the rates are fetched, and how the last attempt went.
ALTER TABLE "Preference" ADD COLUMN "ratesOn" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Preference" ADD COLUMN "ratesTime" TEXT NOT NULL DEFAULT '09:15';
ALTER TABLE "Preference" ADD COLUMN "ratesEvery" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "Preference" ADD COLUMN "ratesCoins" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Preference" ADD COLUMN "lastAt" DATETIME;
ALTER TABLE "Preference" ADD COLUMN "lastTriedAt" DATETIME;
ALTER TABLE "Preference" ADD COLUMN "lastError" TEXT NOT NULL DEFAULT '';
