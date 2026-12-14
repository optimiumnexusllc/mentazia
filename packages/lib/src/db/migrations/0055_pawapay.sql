ALTER TABLE "mobile_money_providers" ADD COLUMN "signing_keys" jsonb;--> statement-breakpoint
ALTER TABLE "mobile_money_providers" ADD COLUMN "account_config" jsonb;--> statement-breakpoint
ALTER TABLE "mobile_money_providers" ADD COLUMN "account_config_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mobile_money_providers" ADD COLUMN "availability" jsonb;--> statement-breakpoint
ALTER TABLE "mobile_money_providers" ADD COLUMN "availability_at" timestamp with time zone;--> statement-breakpoint
UPDATE "mobile_money_providers" SET "enabled" = false WHERE "provider" = 'cinetpay';