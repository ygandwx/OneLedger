-- What a transfer to or from the account of someone holding a company's money was for: 备用金, 借款 or 报销款.
ALTER TABLE "Transfer" ADD COLUMN "fundKind" TEXT NOT NULL DEFAULT '';

-- When spending from such an account was accepted, the transfer that paid it back, and why it was sent back instead.
ALTER TABLE "Expense" ADD COLUMN "claimedOn" TEXT;
ALTER TABLE "Expense" ADD COLUMN "claimTransferId" TEXT REFERENCES "Transfer" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Expense" ADD COLUMN "claimNote" TEXT NOT NULL DEFAULT '';
CREATE INDEX "Expense_claimTransferId_idx" ON "Expense"("claimTransferId");
