CREATE TABLE "AuditLog" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "changes" TEXT NOT NULL
);
CREATE INDEX "AuditLog_at_idx" ON "AuditLog"("at");
CREATE INDEX "AuditLog_model_recordId_idx" ON "AuditLog"("model", "recordId");

CREATE TABLE "OffsiteBackup" (
    "id" INTEGER NOT NULL PRIMARY KEY DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "kind" TEXT NOT NULL,
    "config" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "passphrase" TEXT NOT NULL,
    "savedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" DATETIME,
    "lastName" TEXT NOT NULL DEFAULT '',
    "lastSize" BIGINT NOT NULL DEFAULT 0,
    "lastError" TEXT NOT NULL DEFAULT '',
    "lastErrorAt" DATETIME
);

CREATE TABLE "OffsiteUpload" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "place" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "OffsiteUpload_place_name_key" ON "OffsiteUpload"("place", "name");
