-- A read-only key for Stripe, and what Stripe says each payment really brought in.
ALTER TABLE "WhmcsSite" ADD COLUMN "stripeKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "WhmcsPayment" ADD COLUMN "actualCurrency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "WhmcsPayment" ADD COLUMN "actualAmount" TEXT NOT NULL DEFAULT '';
ALTER TABLE "WhmcsPayment" ADD COLUMN "actualFee" TEXT NOT NULL DEFAULT '';
