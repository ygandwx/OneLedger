-- Several Telegram bots can be connected. The one set so far moves here and becomes the default.
CREATE TABLE "TelegramBot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "botId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "username" TEXT NOT NULL DEFAULT '',
    "chat" TEXT NOT NULL DEFAULT '',
    "lastSentAt" DATETIME,
    "lastError" TEXT NOT NULL DEFAULT '',
    "lastErrorAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "TelegramBot_botId_chatId_key" ON "TelegramBot"("botId", "chatId");
INSERT INTO "TelegramBot" ("id", "botId", "secret", "chatId", "name", "username", "chat", "lastSentAt", "lastError", "lastErrorAt", "createdAt")
SELECT lower(hex(randomblob(12))), substr("secret", 1, instr("secret", ':') - 1), "secret", json_extract("config", '$.chatId'),
  coalesce(json_extract("config", '$.bot.name'), ''), coalesce(json_extract("config", '$.bot.username'), ''), coalesce(json_extract("config", '$.chat'), ''),
  "lastSentAt", "lastError", "lastErrorAt", CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "NotifyChannel" WHERE "id" = 'Telegram' AND "secret" <> '' AND json_extract("config", '$.chatId') IS NOT NULL;
UPDATE "NotifyChannel" SET "secret" = '', "lastSentAt" = NULL, "lastError" = '', "lastErrorAt" = NULL,
  "config" = json_object('defaultBot', coalesce((SELECT "id" FROM "TelegramBot" LIMIT 1), '')) WHERE "id" = 'Telegram';
