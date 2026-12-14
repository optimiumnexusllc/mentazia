ALTER TABLE "mobile_money_payments" ADD COLUMN "granted_ms" bigint;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "refund_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "refund_revoke" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "refund_revoke_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mobile_money_providers" ADD COLUMN "test_organization_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "prepaid_plans" ADD COLUMN "anchor_day" integer;