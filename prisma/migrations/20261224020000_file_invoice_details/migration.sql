-- Invoice details are optional; existing files keep them empty.
ALTER TABLE "StoredFile" ADD COLUMN "invoiceNumber" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "invoiceDate" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "taxAmount" BIGINT;
ALTER TABLE "StoredFile" ADD COLUMN "taxCurrency" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "sellerName" TEXT;
ALTER TABLE "StoredFile" ADD COLUMN "buyerName" TEXT;
