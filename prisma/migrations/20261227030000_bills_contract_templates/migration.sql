-- Bills sent to customers. They ask for payment and never count as income.
CREATE TABLE "Bill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "number" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT '账单',
    "language" TEXT NOT NULL DEFAULT 'zh',
    "entityId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "leaseId" TEXT,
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
    CONSTRAINT "Bill_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Bill_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "Lease" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (type IN ('账单','形式发票')),
    CHECK (language IN ('zh','en')),
    CHECK (status IN ('未付','已付','已作废')),
    CHECK (currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR'))
);
CREATE UNIQUE INDEX "Bill_entityId_number_key" ON "Bill"("entityId", "number");
CREATE INDEX "Bill_status_dueOn_idx" ON "Bill"("status", "dueOn");
CREATE INDEX "Bill_leaseId_idx" ON "Bill"("leaseId");
CREATE TABLE "BillLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "billId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" TEXT NOT NULL,
    "unitPrice" BIGINT NOT NULL,
    CONSTRAINT "BillLine_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BillLine_billId_position_key" ON "BillLine"("billId", "position");

-- The wording a contract is filled in from, and the text of a contract made that way.
CREATE TABLE "ContractTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'zh',
    "body" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (language IN ('zh','en'))
);
ALTER TABLE "Contract" ADD COLUMN "body" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Contract" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'zh';
