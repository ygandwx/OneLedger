-- The state a company is registered in, for the United States.
ALTER TABLE "CompanyProfile" ADD COLUMN "state" TEXT NOT NULL DEFAULT '';

-- Customers, what is let to them, and the contracts signed.
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "company" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "wechat" TEXT NOT NULL DEFAULT '',
    "telegram" TEXT NOT NULL DEFAULT '',
    "whatsapp" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Resource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "asn" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "spec" TEXT NOT NULL DEFAULT '',
    "supplier" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Resource_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (type IN ('服务器','IP 地址','机柜','带宽','其他'))
);

CREATE TABLE "Lease" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "expiresOn" TEXT NOT NULL,
    "cycleMonths" INTEGER NOT NULL DEFAULT 1,
    "amount" BIGINT,
    "currency" TEXT NOT NULL,
    "graceDays" INTEGER,
    "reminderDays" TEXT NOT NULL DEFAULT '7,3,1',
    "status" TEXT NOT NULL DEFAULT '租用中',
    "endedOn" TEXT,
    "endReason" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Lease_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Lease_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (status IN ('租用中','已退租')),
    CHECK (cycleMonths >= 1),
    CHECK (graceDays IS NULL OR graceDays >= 0),
    CHECK (amount IS NULL OR amount >= 0),
    CHECK (expiresOn >= startsOn)
);

CREATE TABLE "ResourceUse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "leaseId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "releasedOn" TEXT,
    "closedByLease" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ResourceUse_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "Lease" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResourceUse_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "LeaseLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "leaseId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "startsOn" TEXT,
    "expiresOn" TEXT,
    "amount" BIGINT,
    "currency" TEXT,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaseLog_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "Lease" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "Contract" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "entityId" TEXT NOT NULL,
    "customerId" TEXT,
    "ourName" TEXT NOT NULL,
    "ourNumber" TEXT NOT NULL DEFAULT '',
    "ourAddress" TEXT NOT NULL DEFAULT '',
    "ourContact" TEXT NOT NULL DEFAULT '',
    "otherName" TEXT NOT NULL,
    "otherNumber" TEXT NOT NULL DEFAULT '',
    "otherAddress" TEXT NOT NULL DEFAULT '',
    "otherContact" TEXT NOT NULL DEFAULT '',
    "signedOn" TEXT,
    "startsOn" TEXT,
    "expiresOn" TEXT,
    "amount" BIGINT,
    "currency" TEXT,
    "reminderDays" TEXT NOT NULL DEFAULT '30,7,1',
    "status" TEXT NOT NULL DEFAULT '有效',
    "endedOn" TEXT,
    "endReason" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Contract_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Contract_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (currency IS NULL OR currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (status IN ('有效','已终止')),
    CHECK (amount IS NULL OR amount >= 0)
);

CREATE TABLE "_ContractToResource" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_ContractToResource_A_fkey" FOREIGN KEY ("A") REFERENCES "Contract" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_ContractToResource_B_fkey" FOREIGN KEY ("B") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "StoredFile" ADD COLUMN "contractId" TEXT REFERENCES "Contract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "StoredFile_contractId_idx" ON "StoredFile"("contractId");
CREATE INDEX "Resource_entityId_idx" ON "Resource"("entityId");
CREATE INDEX "Lease_status_expiresOn_idx" ON "Lease"("status", "expiresOn");
CREATE INDEX "ResourceUse_leaseId_idx" ON "ResourceUse"("leaseId");
CREATE INDEX "ResourceUse_resourceId_releasedOn_idx" ON "ResourceUse"("resourceId", "releasedOn");
CREATE INDEX "LeaseLog_leaseId_createdAt_idx" ON "LeaseLog"("leaseId", "createdAt");
CREATE INDEX "Contract_status_expiresOn_idx" ON "Contract"("status", "expiresOn");
CREATE UNIQUE INDEX "_ContractToResource_AB_unique" ON "_ContractToResource"("A", "B");
CREATE INDEX "_ContractToResource_B_index" ON "_ContractToResource"("B");
-- A resource can be let to one customer at a time.
CREATE UNIQUE INDEX "ResourceUse_open_key" ON "ResourceUse"("resourceId") WHERE "releasedOn" IS NULL;
