-- How to reach the user outside the ledger. One row per channel: Telegram or 邮件.
CREATE TABLE "NotifyChannel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "config" TEXT NOT NULL DEFAULT '{}',
    "secret" TEXT NOT NULL DEFAULT '',
    "lastSentAt" DATETIME,
    "lastError" TEXT NOT NULL DEFAULT '',
    "lastErrorAt" DATETIME
);
