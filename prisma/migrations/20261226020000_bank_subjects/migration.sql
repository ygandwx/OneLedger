-- A bank lists the subjects that use it, so it shows under them before it has any card or account.
CREATE TABLE "_BankToEntity" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_BankToEntity_A_fkey" FOREIGN KEY ("A") REFERENCES "Bank" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_BankToEntity_B_fkey" FOREIGN KEY ("B") REFERENCES "Entity" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "_BankToEntity_AB_unique" ON "_BankToEntity"("A", "B");
CREATE INDEX "_BankToEntity_B_index" ON "_BankToEntity"("B");

INSERT INTO "_BankToEntity" ("A", "B") SELECT DISTINCT "bankId", "entityId" FROM "Card" WHERE "bankId" IS NOT NULL;
-- An empty bank can only belong to the one subject there is. With several, it is left for the user to choose.
INSERT INTO "_BankToEntity" ("A", "B") SELECT "Bank"."id", "Entity"."id" FROM "Bank", "Entity"
WHERE (SELECT count(*) FROM "Entity") = 1 AND "Bank"."id" NOT IN (SELECT "A" FROM "_BankToEntity");
