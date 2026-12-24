-- A payment account may hold several currencies; "currency" stays its default. Bank accounts may keep the whole number.
ALTER TABLE "Card" ADD COLUMN "extraCurrencies" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Card" ADD COLUMN "accountNumber" TEXT;
