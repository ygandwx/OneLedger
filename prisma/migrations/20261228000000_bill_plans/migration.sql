-- Bills that come back on a fixed day, for example under a contract.
CREATE TABLE "BillPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "contractId" TEXT,
    "payDay" INTEGER NOT NULL,
    "cycleMonths" INTEGER NOT NULL DEFAULT 1,
    "nextDue" TEXT NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 10,
    "endDate" TEXT,
    "status" TEXT NOT NULL DEFAULT '进行中',
    "draft" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BillPlan_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "BillPlan_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "BillPlan_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "BillPlan_status_nextDue_idx" ON "BillPlan"("status", "nextDue");
ALTER TABLE "Bill" ADD COLUMN "planId" TEXT REFERENCES "BillPlan" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Bill" ADD COLUMN "planDue" TEXT;
CREATE UNIQUE INDEX "Bill_planId_planDue_key" ON "Bill"("planId", "planDue");

-- What Stripe charges apart from its payments, one entry a month.
ALTER TABLE "WhmcsSite" ADD COLUMN "stripeFees" BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE "StripeFee" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" TEXT NOT NULL,
    "expenseId" TEXT,
    CONSTRAINT "StripeFee_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "WhmcsSite" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StripeFee_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StripeFee_siteId_month_currency_key" ON "StripeFee"("siteId", "month", "currency");
