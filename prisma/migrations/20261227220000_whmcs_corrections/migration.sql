-- What someone corrected here stays apart from what WHMCS says, so that a sync does not undo it.
ALTER TABLE "WhmcsPayment" ADD COLUMN "gatewayAs" TEXT NOT NULL DEFAULT '';
ALTER TABLE "WhmcsPayment" ADD COLUMN "feeAs" TEXT NOT NULL DEFAULT '';
