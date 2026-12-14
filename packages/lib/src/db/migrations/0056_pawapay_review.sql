ALTER TABLE "mobile_money_payments" ADD COLUMN "account_fingerprint" text;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "revoked_ms" bigint;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "revoked_plan" text;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "revoke_restored_at" timestamp with time zone;--> statement-breakpoint
-- pawaPay operator ids are unique per operator only: kept as "<operator>:<id>" from now on.
UPDATE "mobile_money_payments"
SET "provider_transaction_id" = "payment_method" || ':' || "provider_transaction_id"
WHERE "provider" = 'pawapay'
	AND "payment_method" IS NOT NULL
	AND "provider_transaction_id" IS NOT NULL
	AND "provider_transaction_id" <> "reference"
	AND "provider_transaction_id" NOT LIKE "payment_method" || ':%';
