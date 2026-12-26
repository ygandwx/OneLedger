-- Cards and bank accounts are kept under the bank that issued them.
CREATE TABLE "Bank" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX "Bank_name_key" ON "Bank"("name");

ALTER TABLE "Card" ADD COLUMN "bankId" TEXT REFERENCES "Bank" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Issuers typed on existing cards and accounts become banks. Those without one stay unassigned.
INSERT INTO "Bank" ("id", "name")
SELECT 'bank-' || lower(hex(randomblob(12))), "issuer" FROM (
    SELECT DISTINCT trim("issuer") AS "issuer" FROM "Card"
    WHERE "type" IN ('信用卡','借记卡','虚拟卡','银行账户') AND trim("issuer") <> ''
);
UPDATE "Card" SET "bankId" = (SELECT "id" FROM "Bank" WHERE "name" = trim("Card"."issuer")), "issuer" = ''
WHERE "type" IN ('信用卡','借记卡','虚拟卡','银行账户') AND trim("issuer") <> '';
