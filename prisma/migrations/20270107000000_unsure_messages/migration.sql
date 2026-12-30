-- When a message was handed over without an answer, so that it is not sent again by itself.
ALTER TABLE "Notification" ADD COLUMN "unsureAt" DATETIME;
