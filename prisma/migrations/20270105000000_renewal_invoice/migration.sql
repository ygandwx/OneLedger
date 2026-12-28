-- The WHMCS invoice a renewal was paid with. Each invoice renews a lease only once.
ALTER TABLE "LeaseLog" ADD COLUMN "invoiceId" TEXT REFERENCES "WhmcsInvoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "LeaseLog_leaseId_invoiceId_key" ON "LeaseLog"("leaseId", "invoiceId");
CREATE INDEX "LeaseLog_invoiceId_idx" ON "LeaseLog"("invoiceId");
