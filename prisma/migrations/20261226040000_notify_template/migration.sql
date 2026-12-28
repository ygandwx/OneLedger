-- The wording of the daily summary, one row, and the mail subject kept with each summary until it is sent.
CREATE TABLE "NotifyTemplate" (
    "id" INTEGER NOT NULL PRIMARY KEY DEFAULT 1,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "item" TEXT NOT NULL
);
ALTER TABLE "Notification" ADD COLUMN "subject" TEXT NOT NULL DEFAULT '';
