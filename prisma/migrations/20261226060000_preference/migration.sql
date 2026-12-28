-- Choices for the whole ledger, one row. baseCurrency is what the rates page compares other currencies with.
CREATE TABLE "Preference" (
    "id" INTEGER NOT NULL PRIMARY KEY DEFAULT 1,
    "baseCurrency" TEXT NOT NULL DEFAULT 'USD'
);
