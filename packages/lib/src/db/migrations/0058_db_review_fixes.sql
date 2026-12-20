-- idx_prompt_runs_admin (0003), member_organization_id_user_id_uidx (0014) and subscription_reference_id_idx
-- (0012) already exist, written by hand; they are only declared in the schema now, hence IF NOT EXISTS.
-- drizzle-kit migrate runs every pending migration in one transaction, so CREATE INDEX CONCURRENTLY is not possible.
ALTER TABLE "mobile_money_payments" DROP CONSTRAINT "mobile_money_payments_organization_id_organization_id_fk";
--> statement-breakpoint
DROP INDEX "brands_organization_id_idx";--> statement-breakpoint
DROP INDEX "prompt_runs_created_at_idx";--> statement-breakpoint
DROP INDEX "prompts_brand_id_idx";--> statement-breakpoint
ALTER TABLE "demand_budget" ALTER COLUMN "reserved_usd" SET DATA TYPE numeric(12, 6);--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD CONSTRAINT "mobile_money_payments_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prompt_runs_brand_id_created_at_idx" ON "prompt_runs" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_prompt_runs_admin" ON "prompt_runs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "member_organization_id_user_id_uidx" ON "member" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscription_reference_id_idx" ON "subscription" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "accuracy_error_occurrences_run_idx" ON "accuracy_error_occurrences" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "billing_events_subscription_idx" ON "billing_events" USING btree ("stripe_subscription_id");