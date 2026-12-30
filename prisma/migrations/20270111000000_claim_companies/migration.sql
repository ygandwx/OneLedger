-- Companies of the person's own making, which payees on claims are listed under. They may be empty.
CREATE TABLE "ClaimCompany" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL
);
CREATE UNIQUE INDEX "ClaimCompany_name_key" ON "ClaimCompany"("name");
INSERT INTO "ClaimCompany" ("id", "name") SELECT 'c' || lower(hex(randomblob(12))), "name" FROM (SELECT DISTINCT "name" FROM "ClaimPayee");
CREATE TABLE "new_ClaimPayee" (
    "payee" TEXT NOT NULL PRIMARY KEY,
    "companyId" TEXT NOT NULL,
    CONSTRAINT "ClaimPayee_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "ClaimCompany" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ClaimPayee" ("payee", "companyId") SELECT p."payee", c."id" FROM "ClaimPayee" p JOIN "ClaimCompany" c ON c."name" = p."name";
DROP TABLE "ClaimPayee";
ALTER TABLE "new_ClaimPayee" RENAME TO "ClaimPayee";
CREATE INDEX "ClaimPayee_companyId_idx" ON "ClaimPayee"("companyId");
