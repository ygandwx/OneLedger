-- CreateTable
CREATE TABLE "WhmcsSite" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "websiteId" TEXT,
    "categoryId" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "accessKey" TEXT NOT NULL DEFAULT '',
    "startOn" TEXT NOT NULL,
    "everyHours" INTEGER NOT NULL DEFAULT 24,
    "autoBook" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastTriedAt" DATETIME,
    "lastSyncAt" DATETIME,
    "lastError" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "WhmcsSite_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WhmcsSite_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "Website" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WhmcsSite_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WhmcsGateway" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cardId" TEXT,
    CONSTRAINT "WhmcsGateway_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "WhmcsSite" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WhmcsGateway_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WhmcsClient" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "remoteId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "customerId" TEXT,
    CONSTRAINT "WhmcsClient_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "WhmcsSite" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WhmcsClient_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WhmcsInvoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "remoteId" INTEGER NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "clientId" INTEGER NOT NULL,
    "issuedOn" TEXT NOT NULL,
    "dueOn" TEXT,
    "paidOn" TEXT,
    "status" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" TEXT NOT NULL,
    "credit" TEXT NOT NULL DEFAULT '0',
    "received" TEXT NOT NULL DEFAULT '0',
    "refunded" TEXT NOT NULL DEFAULT '0',
    "gateway" TEXT NOT NULL DEFAULT '',
    "gone" BOOLEAN NOT NULL DEFAULT false,
    "items" TEXT NOT NULL DEFAULT '',
    "stamp" TEXT NOT NULL DEFAULT '',
    "itemStamp" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "WhmcsInvoice_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "WhmcsSite" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WhmcsPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "remoteId" INTEGER NOT NULL,
    "invoiceId" INTEGER NOT NULL DEFAULT 0,
    "clientId" INTEGER NOT NULL DEFAULT 0,
    "refundOf" INTEGER NOT NULL DEFAULT 0,
    "date" TEXT NOT NULL,
    "gateway" TEXT NOT NULL DEFAULT '',
    "transid" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT '',
    "amountIn" TEXT NOT NULL DEFAULT '0',
    "amountOut" TEXT NOT NULL DEFAULT '0',
    "fee" TEXT NOT NULL DEFAULT '0',
    "state" TEXT NOT NULL DEFAULT '待入账',
    "alert" TEXT NOT NULL DEFAULT '',
    "linked" BOOLEAN NOT NULL DEFAULT false,
    "expenseId" TEXT,
    CONSTRAINT "WhmcsPayment_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "WhmcsSite" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WhmcsPayment_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "WhmcsSite_url_key" ON "WhmcsSite"("url");

-- CreateIndex
CREATE UNIQUE INDEX "WhmcsGateway_siteId_module_key" ON "WhmcsGateway"("siteId", "module");

-- CreateIndex
CREATE UNIQUE INDEX "WhmcsClient_siteId_remoteId_key" ON "WhmcsClient"("siteId", "remoteId");

-- CreateIndex
CREATE INDEX "WhmcsInvoice_status_issuedOn_idx" ON "WhmcsInvoice"("status", "issuedOn");

-- CreateIndex
CREATE UNIQUE INDEX "WhmcsInvoice_siteId_remoteId_key" ON "WhmcsInvoice"("siteId", "remoteId");

-- CreateIndex
CREATE UNIQUE INDEX "WhmcsPayment_expenseId_key" ON "WhmcsPayment"("expenseId");

-- CreateIndex
CREATE INDEX "WhmcsPayment_state_date_idx" ON "WhmcsPayment"("state", "date");

-- CreateIndex
CREATE UNIQUE INDEX "WhmcsPayment_siteId_remoteId_key" ON "WhmcsPayment"("siteId", "remoteId");

