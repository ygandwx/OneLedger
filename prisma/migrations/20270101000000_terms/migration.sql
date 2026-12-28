-- A repeating item or bill as the periods of a contract: when the first one is paid, and the day it covers from.
ALTER TABLE "RecurringItem" ADD COLUMN "contractId" TEXT REFERENCES "Contract" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecurringItem" ADD COLUMN "firstDue" TEXT;
ALTER TABLE "RecurringItem" ADD COLUMN "coversFrom" TEXT;
ALTER TABLE "RecurringItem" ADD COLUMN "laterAmount" BIGINT;
ALTER TABLE "RecurringItem" ADD COLUMN "laterFrom" TEXT;
ALTER TABLE "BillPlan" ADD COLUMN "firstDue" TEXT;
ALTER TABLE "BillPlan" ADD COLUMN "coversFrom" TEXT;
-- What a contract asks for once, such as a deposit.
CREATE TABLE "ContractFee" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contractId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "dueOn" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContractFee_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ContractFee_contractId_idx" ON "ContractFee"("contractId");
-- The part of an entry that pays one period, or one of those fees.
CREATE TABLE "TermPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expenseId" TEXT NOT NULL,
    "recurringId" TEXT,
    "planId" TEXT,
    "due" TEXT,
    "feeId" TEXT,
    "amount" BIGINT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TermPayment_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TermPayment_recurringId_fkey" FOREIGN KEY ("recurringId") REFERENCES "RecurringItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TermPayment_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillPlan" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TermPayment_feeId_fkey" FOREIGN KEY ("feeId") REFERENCES "ContractFee" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "TermPayment_expenseId_idx" ON "TermPayment"("expenseId");
CREATE INDEX "TermPayment_recurringId_due_idx" ON "TermPayment"("recurringId", "due");
CREATE INDEX "TermPayment_planId_due_idx" ON "TermPayment"("planId", "due");
CREATE INDEX "TermPayment_feeId_idx" ON "TermPayment"("feeId");
