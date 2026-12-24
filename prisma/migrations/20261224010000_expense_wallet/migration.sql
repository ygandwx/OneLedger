-- cardId stays the tool that was charged. walletId is the wallet used on the way; existing rows are left undistinguished.
ALTER TABLE "Expense" ADD COLUMN "walletId" TEXT
    CONSTRAINT "Expense_walletId_fkey" REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
