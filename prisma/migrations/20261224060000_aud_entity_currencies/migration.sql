-- Adds AUD, and lets an entity list several currencies ("currency" stays its default).
-- SQLite cannot change a CHECK in place, so the tables that check currencies are rebuilt with their rows.
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

CREATE TABLE "new_Entity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "notes" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    CHECK (type IN ('个人','公司')),
    CHECK (currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR'))
);
INSERT INTO "new_Entity" ("id", "type", "name", "currency", "notes", "archived") SELECT "id", "type", "name", "currency", "notes", "archived" FROM "Entity";
DROP TABLE "Entity";
ALTER TABLE "new_Entity" RENAME TO "Entity";

CREATE TABLE "new_Expense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" TEXT NOT NULL,
    "websiteId" TEXT,
    "accountId" TEXT,
    "cardId" TEXT,
    "payerId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "originalAmount" BIGINT NOT NULL,
    "originalCurrency" TEXT NOT NULL,
    "bookedAmount" BIGINT NOT NULL,
    "bookedCurrency" TEXT NOT NULL,
    "fee" BIGINT NOT NULL DEFAULT 0,
    "orderNumber" TEXT NOT NULL DEFAULT '',
    "categoryId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "refundOfId" TEXT,
    "recurringId" TEXT,
    "occurrenceDate" TEXT,
    "invoiceStatus" TEXT NOT NULL DEFAULT '未取得',
    "settled" BOOLEAN NOT NULL DEFAULT false,
    "rateOverride" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "walletId" TEXT,
    "kind" TEXT NOT NULL DEFAULT '支出',
    "counterparty" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "Expense_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "Website" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Expense_refundOfId_fkey" FOREIGN KEY ("refundOfId") REFERENCES "Expense" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "Expense_recurringId_fkey" FOREIGN KEY ("recurringId") REFERENCES "RecurringItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (originalCurrency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (bookedCurrency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (status IN ('待确认','已入账','已退款','未扣款','未到账')),
    CHECK (kind IN ('支出','收入'))
);
INSERT INTO "new_Expense" ("id", "date", "websiteId", "accountId", "cardId", "payerId", "ownerId", "originalAmount", "originalCurrency", "bookedAmount", "bookedCurrency", "fee", "orderNumber", "categoryId", "status", "refundOfId", "recurringId", "occurrenceDate", "invoiceStatus", "settled", "rateOverride", "notes", "deleted", "createdAt", "walletId", "kind", "counterparty") SELECT "id", "date", "websiteId", "accountId", "cardId", "payerId", "ownerId", "originalAmount", "originalCurrency", "bookedAmount", "bookedCurrency", "fee", "orderNumber", "categoryId", "status", "refundOfId", "recurringId", "occurrenceDate", "invoiceStatus", "settled", "rateOverride", "notes", "deleted", "createdAt", "walletId", "kind", "counterparty" FROM "Expense";
DROP TABLE "Expense";
ALTER TABLE "new_Expense" RENAME TO "Expense";
CREATE INDEX "Expense_date_deleted_status_idx" ON "Expense"("date", "deleted", "status");
CREATE UNIQUE INDEX "Expense_recurringId_occurrenceDate_key" ON "Expense"("recurringId", "occurrenceDate");

CREATE TABLE "new_RecurringItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "websiteId" TEXT,
    "accountId" TEXT,
    "cardId" TEXT,
    "amount" BIGINT,
    "currency" TEXT,
    "frequency" TEXT NOT NULL,
    "intervalMonths" INTEGER NOT NULL DEFAULT 1,
    "anchorDay" INTEGER NOT NULL,
    "nextDue" TEXT NOT NULL,
    "reminderDays" TEXT NOT NULL DEFAULT '7,1',
    "autoGenerate" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT '有效',
    "notes" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "RecurringItem_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RecurringItem_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "Website" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RecurringItem_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RecurringItem_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (currency IS NULL OR currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (intervalMonths >= 1),
    CHECK (anchorDay BETWEEN 1 AND 31)
);
INSERT INTO "new_RecurringItem" ("id", "type", "title", "entityId", "websiteId", "accountId", "cardId", "amount", "currency", "frequency", "intervalMonths", "anchorDay", "nextDue", "reminderDays", "autoGenerate", "status", "notes") SELECT "id", "type", "title", "entityId", "websiteId", "accountId", "cardId", "amount", "currency", "frequency", "intervalMonths", "anchorDay", "nextDue", "reminderDays", "autoGenerate", "status", "notes" FROM "RecurringItem";
DROP TABLE "RecurringItem";
ALTER TABLE "new_RecurringItem" RENAME TO "RecurringItem";
CREATE INDEX "RecurringItem_status_nextDue_idx" ON "RecurringItem"("status", "nextDue");

CREATE TABLE "new_ExchangeRate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" TEXT NOT NULL,
    "base" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "rate" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    CHECK (base IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (quote IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (base <> quote),
    CHECK (source IN ('自动','手动'))
);
INSERT INTO "new_ExchangeRate" ("id", "date", "base", "quote", "rate", "source") SELECT "id", "date", "base", "quote", "rate", "source" FROM "ExchangeRate";
DROP TABLE "ExchangeRate";
ALTER TABLE "new_ExchangeRate" RENAME TO "ExchangeRate";
CREATE INDEX "ExchangeRate_base_quote_date_idx" ON "ExchangeRate"("base", "quote", "date");
CREATE UNIQUE INDEX "ExchangeRate_date_base_quote_key" ON "ExchangeRate"("date", "base", "quote");

CREATE TABLE "new_Transfer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fromCardId" TEXT NOT NULL,
    "toCardId" TEXT NOT NULL,
    "fromAmount" BIGINT NOT NULL,
    "fromCurrency" TEXT NOT NULL,
    "toAmount" BIGINT NOT NULL,
    "toCurrency" TEXT NOT NULL,
    "fee" BIGINT NOT NULL DEFAULT 0,
    "reference" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Transfer_fromCardId_fkey" FOREIGN KEY ("fromCardId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Transfer_toCardId_fkey" FOREIGN KEY ("toCardId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (fromCurrency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (toCurrency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (fromAmount > 0 AND toAmount > 0 AND fee >= 0)
);
INSERT INTO "new_Transfer" ("id", "date", "type", "fromCardId", "toCardId", "fromAmount", "fromCurrency", "toAmount", "toCurrency", "fee", "reference", "notes", "deleted", "createdAt") SELECT "id", "date", "type", "fromCardId", "toCardId", "fromAmount", "fromCurrency", "toAmount", "toCurrency", "fee", "reference", "notes", "deleted", "createdAt" FROM "Transfer";
DROP TABLE "Transfer";
ALTER TABLE "new_Transfer" RENAME TO "Transfer";
CREATE INDEX "Transfer_date_deleted_idx" ON "Transfer"("date", "deleted");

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
    CHECK (currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR')),
    CHECK (creditLimit IS NULL OR creditLimit >= 0),
    CHECK (annualFee IS NULL OR annualFee >= 0),
    CHECK (status IN ('正常','冻结','挂失','停用','已注销','已过期','已更换','已销毁')),
    CHECK (termsCurrency IS NULL OR termsCurrency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR'))
);
INSERT INTO "new_Card" ("id", "entityId", "type", "name", "issuer", "last4", "currency", "expiresOn", "status", "replacementId", "creditLimit", "statementDay", "paymentDay", "annualFee", "annualFeeDate", "notes", "archived", "termsCurrency", "network", "address", "extraCurrencies", "accountNumber", "finalPaymentDue") SELECT "id", "entityId", "type", "name", "issuer", "last4", "currency", "expiresOn", "status", "replacementId", "creditLimit", "statementDay", "paymentDay", "annualFee", "annualFeeDate", "notes", "archived", "termsCurrency", "network", "address", "extraCurrencies", "accountNumber", "finalPaymentDue" FROM "Card";
DROP TABLE "Card";
ALTER TABLE "new_Card" RENAME TO "Card";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

ALTER TABLE "Entity" ADD COLUMN "extraCurrencies" TEXT NOT NULL DEFAULT '';
