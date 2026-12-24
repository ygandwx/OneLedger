-- Cards gain the statuses 已更换 and 已销毁. SQLite cannot change a CHECK in place, so the table is rebuilt with its rows.
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

CREATE TABLE "new_Card" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "issuer" TEXT NOT NULL DEFAULT '',
    "last4" TEXT,
    "currency" TEXT NOT NULL,
    "expiresOn" TEXT,
    "status" TEXT NOT NULL DEFAULT '正常',
    "replacementId" TEXT,
    "creditLimit" BIGINT,
    "statementDay" INTEGER,
    "paymentDay" INTEGER,
    "annualFee" BIGINT,
    "annualFeeDate" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "termsCurrency" TEXT,
    "network" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "extraCurrencies" TEXT NOT NULL DEFAULT '',
    "accountNumber" TEXT,
    "finalPaymentDue" TEXT,
    CONSTRAINT "Card_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Card_replacementId_fkey" FOREIGN KEY ("replacementId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CHECK (last4 IS NULL OR last4 GLOB '[0-9][0-9][0-9][0-9]'),
    CHECK (replacementId IS NULL OR replacementId <> id),
    CHECK (statementDay IS NULL OR statementDay BETWEEN 1 AND 31),
    CHECK (paymentDay IS NULL OR paymentDay BETWEEN 1 AND 31),
    CHECK (currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','USDT','USDC','XMR')),
    CHECK (creditLimit IS NULL OR creditLimit >= 0),
    CHECK (annualFee IS NULL OR annualFee >= 0),
    CHECK (status IN ('正常','冻结','挂失','停用','已注销','已过期','已更换','已销毁')),
    CHECK (termsCurrency IS NULL OR termsCurrency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','USDT','USDC','XMR'))
);
INSERT INTO "new_Card" ("id", "entityId", "type", "name", "issuer", "last4", "currency", "expiresOn", "status", "replacementId", "creditLimit", "statementDay", "paymentDay", "annualFee", "annualFeeDate", "notes", "archived", "termsCurrency", "network", "address", "extraCurrencies", "accountNumber") SELECT "id", "entityId", "type", "name", "issuer", "last4", "currency", "expiresOn", "status", "replacementId", "creditLimit", "statementDay", "paymentDay", "annualFee", "annualFeeDate", "notes", "archived", "termsCurrency", "network", "address", "extraCurrencies", "accountNumber" FROM "Card";
DROP TABLE "Card";
ALTER TABLE "new_Card" RENAME TO "Card";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

ALTER TABLE "CardStatusLog" ADD COLUMN "effectiveOn" TEXT;
ALTER TABLE "CardStatusLog" ADD COLUMN "oldExpiresOn" TEXT;
ALTER TABLE "CardStatusLog" ADD COLUMN "newExpiresOn" TEXT;

-- A renewed document keeps its earlier periods. The current period stays on the document.
ALTER TABLE "StoredFile" ADD COLUMN "startsOn" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "reminderDays" TEXT NOT NULL DEFAULT '30,7,1';
ALTER TABLE "StoredFile" ADD COLUMN "status" TEXT NOT NULL DEFAULT '有效' CHECK (status IN ('有效','已终止'));
ALTER TABLE "StoredFile" ADD COLUMN "endedOn" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "endReason" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoredFile" ADD COLUMN "renewalOfId" TEXT REFERENCES "StoredFile" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "StoredFile" ADD COLUMN "currentFileId" TEXT;
CREATE INDEX "StoredFile_renewalOfId_idx" ON "StoredFile"("renewalOfId");
CREATE TABLE "FilePeriod" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fileId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "startsOn" TEXT,
    "expiresOn" TEXT NOT NULL,
    "attachmentId" TEXT,
    "renewedOn" TEXT NOT NULL,
    CONSTRAINT "FilePeriod_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FilePeriod_fileId_number_key" ON "FilePeriod"("fileId", "number");

CREATE TABLE "RecurringLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recurringId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "occurrence" TEXT,
    "reason" TEXT NOT NULL DEFAULT '',
    "serviceUntil" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecurringLog_recurringId_fkey" FOREIGN KEY ("recurringId") REFERENCES "RecurringItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (action IN ('完成','暂停','恢复','取消'))
);
CREATE INDEX "RecurringLog_recurringId_createdAt_idx" ON "RecurringLog"("recurringId", "createdAt");
