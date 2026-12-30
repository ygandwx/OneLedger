-- The period or one-off fee a file was uploaded for before anything was entered: item.ID.DAY, plan.ID.DAY or fee.ID.
ALTER TABLE "StoredFile" ADD COLUMN "term" TEXT;
CREATE INDEX "StoredFile_term_idx" ON "StoredFile"("term");

-- A new authenticator key waits here until a code from it is entered. It ends with the session that asked for it.
ALTER TABLE "Session" ADD COLUMN "pendingTotp" TEXT;
ALTER TABLE "Session" ADD COLUMN "pendingUntil" DATETIME;
