ALTER TABLE "revenue_settings" ADD COLUMN "previous_webhook_token" text;--> statement-breakpoint
ALTER TABLE "revenue_settings" ADD COLUMN "previous_token_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "revenue_settings_previous_token_idx" ON "revenue_settings" USING btree ("previous_webhook_token");