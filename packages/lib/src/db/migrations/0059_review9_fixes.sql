CREATE TABLE "billing_reconcile_attempts" (
	"subscription_id" text PRIMARY KEY NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	"failed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_reconcile_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_reconcile_attempts" ADD CONSTRAINT "billing_reconcile_attempts_subscription_id_subscription_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscription"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_event_idx" ON "webhook_deliveries" USING btree ("event_id");