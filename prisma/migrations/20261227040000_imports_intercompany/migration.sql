-- A statement file being reviewed. The raw table goes once every row has been dealt with.
CREATE TABLE "ImportBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "table" TEXT NOT NULL DEFAULT '',
    "settings" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportBatch_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ImportBatch_cardId_digest_key" ON "ImportBatch"("cardId", "digest");
CREATE TABLE "ImportRow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "batchId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "counterparty" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "orderNumber" TEXT NOT NULL DEFAULT '',
    "method" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT '待处理',
    "expenseId" TEXT,
    CONSTRAINT "ImportRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImportRow_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CHECK (state IN ('待处理','已入账','已忽略')),
    CHECK (kind IN ('支出','收入'))
);
CREATE UNIQUE INDEX "ImportRow_expenseId_key" ON "ImportRow"("expenseId");
CREATE UNIQUE INDEX "ImportRow_batchId_position_key" ON "ImportRow"("batchId", "position");
CREATE INDEX "ImportRow_batchId_state_idx" ON "ImportRow"("batchId", "state");

-- Money or value one subject gave another outside the other records. A repayment is an entry the other way.
CREATE TABLE "EntityLoan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EntityLoan_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EntityLoan_toId_fkey" FOREIGN KEY ("toId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (type IN ('借款','还款','垫付','其他')),
    CHECK (fromId <> toId),
    CHECK (typeof(amount) = 'integer' AND amount > 0),
    CHECK (currency IN ('CNY','USD','GBP','EUR','HKD','SGD','JPY','AUD','USDT','USDC','XMR'))
);
CREATE INDEX "EntityLoan_fromId_toId_idx" ON "EntityLoan"("fromId", "toId");

-- What a transfer between two subjects was for; empty means nobody has said yet.
ALTER TABLE "Transfer" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT '';
