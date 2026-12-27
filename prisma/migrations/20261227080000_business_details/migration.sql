ALTER TABLE "CompanyProfile" ADD COLUMN "agentExpiresOn" TEXT;
ALTER TABLE "CompanyProfile" ADD COLUMN "ein" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "asn" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "arinOrg" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "arinInfo" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Domain" ADD COLUMN "renewalPrice" BIGINT;
ALTER TABLE "Domain" ADD COLUMN "renewalCurrency" TEXT;
ALTER TABLE "Domain" ADD COLUMN "loginAccount" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Domain" ADD COLUMN "cloudflareAccount" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Lease" ADD COLUMN "deposit" BIGINT;
ALTER TABLE "Lease" ADD COLUMN "contractState" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Lease" ADD COLUMN "customerIps" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "vlan" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "gateway" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "mac" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "switchPort" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "powerPort" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "bandwidth" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Resource" ADD COLUMN "traffic" TEXT NOT NULL DEFAULT '';

-- A bill can cover several leases.
CREATE TABLE "_BillToLease" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_BillToLease_A_fkey" FOREIGN KEY ("A") REFERENCES "Bill" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_BillToLease_B_fkey" FOREIGN KEY ("B") REFERENCES "Lease" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "_BillToLease_AB_unique" ON "_BillToLease"("A", "B");
CREATE INDEX "_BillToLease_B_index" ON "_BillToLease"("B");
INSERT INTO "_BillToLease" ("A", "B") SELECT "id", "leaseId" FROM "Bill" WHERE "leaseId" IS NOT NULL;

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Bill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "number" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT '账单',
    "language" TEXT NOT NULL DEFAULT 'zh',
    "entityId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "issuedOn" TEXT NOT NULL,
    "dueOn" TEXT,
    "currency" TEXT NOT NULL,
    "ourName" TEXT NOT NULL,
    "ourNumber" TEXT NOT NULL DEFAULT '',
    "ourAddress" TEXT NOT NULL DEFAULT '',
    "ourContact" TEXT NOT NULL DEFAULT '',
    "otherName" TEXT NOT NULL,
    "otherNumber" TEXT NOT NULL DEFAULT '',
    "otherAddress" TEXT NOT NULL DEFAULT '',
    "otherContact" TEXT NOT NULL DEFAULT '',
    "payTo" TEXT NOT NULL DEFAULT '',
    "taxName" TEXT NOT NULL DEFAULT '',
    "taxRate" TEXT NOT NULL DEFAULT '0',
    "notes" TEXT NOT NULL DEFAULT '',
    "reminderDays" TEXT NOT NULL DEFAULT '3,1',
    "status" TEXT NOT NULL DEFAULT '未付',
    "closedOn" TEXT,
    "closeNote" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Bill_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Bill_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Bill" ("closeNote", "closedOn", "createdAt", "currency", "customerId", "dueOn", "entityId", "id", "issuedOn", "language", "notes", "number", "otherAddress", "otherContact", "otherName", "otherNumber", "ourAddress", "ourContact", "ourName", "ourNumber", "payTo", "reminderDays", "status", "taxName", "taxRate", "type") SELECT "closeNote", "closedOn", "createdAt", "currency", "customerId", "dueOn", "entityId", "id", "issuedOn", "language", "notes", "number", "otherAddress", "otherContact", "otherName", "otherNumber", "ourAddress", "ourContact", "ourName", "ourNumber", "payTo", "reminderDays", "status", "taxName", "taxRate", "type" FROM "Bill";
DROP TABLE "Bill";
ALTER TABLE "new_Bill" RENAME TO "Bill";
CREATE INDEX "Bill_status_dueOn_idx" ON "Bill"("status", "dueOn");
CREATE UNIQUE INDEX "Bill_entityId_number_key" ON "Bill"("entityId", "number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
