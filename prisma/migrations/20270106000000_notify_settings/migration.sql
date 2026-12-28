-- When the daily check runs, what each kind of reminder is sent to, and the regular reports.
ALTER TABLE "Preference" ADD COLUMN "notifyTime" TEXT;
ALTER TABLE "Preference" ADD COLUMN "notifyCheckedOn" TEXT NOT NULL DEFAULT '';
CREATE TABLE "NotifyRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "telegram" BOOLEAN NOT NULL DEFAULT true,
    "mail" BOOLEAN NOT NULL DEFAULT true,
    "days" TEXT NOT NULL DEFAULT '',
    "overdue" TEXT NOT NULL DEFAULT '每天'
);
CREATE TABLE "NotifyReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "day" INTEGER NOT NULL DEFAULT 1,
    "time" TEXT NOT NULL DEFAULT '09:00',
    "telegram" BOOLEAN NOT NULL DEFAULT true,
    "mail" BOOLEAN NOT NULL DEFAULT true,
    "parts" TEXT NOT NULL,
    "lastPeriod" TEXT NOT NULL DEFAULT ''
);
