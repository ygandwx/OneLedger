-- Which suggested filing a recurring item came from, and the suggestions a company does not need.
ALTER TABLE "RecurringItem" ADD COLUMN "complianceKey" TEXT NOT NULL DEFAULT '';
CREATE TABLE "ComplianceSkip" (
    "entityId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    PRIMARY KEY ("entityId", "key"),
    CONSTRAINT "ComplianceSkip_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Domain names, and the addresses whose certificates are watched.
CREATE TABLE "Domain" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "registrar" TEXT NOT NULL DEFAULT '',
    "expiresOn" TEXT,
    "reminderDays" TEXT NOT NULL DEFAULT '30,7,1',
    "notes" TEXT NOT NULL DEFAULT '',
    "checkedAt" DATETIME,
    "problem" TEXT NOT NULL DEFAULT '',
    "archived" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Domain_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "Entity" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Domain_name_key" ON "Domain"("name");
CREATE INDEX "Domain_entityId_idx" ON "Domain"("entityId");
CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "domainId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 443,
    "issuer" TEXT NOT NULL DEFAULT '',
    "expiresOn" TEXT,
    "checkedAt" DATETIME,
    "problem" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "Certificate_domainId_fkey" FOREIGN KEY ("domainId") REFERENCES "Domain" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK (port BETWEEN 1 AND 65535)
);
CREATE UNIQUE INDEX "Certificate_domainId_host_port_key" ON "Certificate"("domainId", "host", "port");

-- What the public registries say about an address block, as last looked up.
CREATE TABLE "NetworkCheck" (
    "resourceId" TEXT NOT NULL PRIMARY KEY,
    "address" TEXT NOT NULL,
    "checkedAt" DATETIME NOT NULL,
    "registry" TEXT NOT NULL DEFAULT '',
    "prefix" TEXT NOT NULL DEFAULT '',
    "origins" TEXT NOT NULL DEFAULT '[]',
    "abuseContact" TEXT NOT NULL DEFAULT '',
    "reverseDns" TEXT NOT NULL DEFAULT '',
    "problem" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "NetworkCheck_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "AbuseReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "resourceId" TEXT NOT NULL,
    "receivedOn" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "reporter" TEXT NOT NULL DEFAULT '',
    "detail" TEXT NOT NULL DEFAULT '',
    "handledOn" TEXT,
    "result" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AbuseReport_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AbuseReport_resourceId_receivedOn_idx" ON "AbuseReport"("resourceId", "receivedOn");
ALTER TABLE "StoredFile" ADD COLUMN "resourceId" TEXT REFERENCES "Resource" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "StoredFile_resourceId_idx" ON "StoredFile"("resourceId");
