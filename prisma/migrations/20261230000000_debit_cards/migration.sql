-- The bank account a debit card takes its money from.
ALTER TABLE "Card" ADD COLUMN "drawsOnId" TEXT REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
