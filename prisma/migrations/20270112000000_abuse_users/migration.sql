-- Who abused an address, when that does not follow from the leases: someone on file, or a name written down.
ALTER TABLE "AbuseReport" ADD COLUMN "customerId" TEXT REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AbuseReport" ADD COLUMN "userName" TEXT NOT NULL DEFAULT '';
CREATE INDEX "AbuseReport_customerId_idx" ON "AbuseReport"("customerId");
