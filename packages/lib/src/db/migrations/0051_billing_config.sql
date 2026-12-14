CREATE TABLE "billing_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" text NOT NULL,
	"actor_email" text NOT NULL,
	"action" text NOT NULL,
	"mode" text NOT NULL,
	"outcome" text NOT NULL,
	"summary" text NOT NULL,
	"before" jsonb,
	"after" jsonb
);
--> statement-breakpoint
ALTER TABLE "billing_audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_config_webhook" (
	"mode" text PRIMARY KEY NOT NULL,
	"account_id" text,
	"endpoint_id" text NOT NULL,
	"url" text NOT NULL,
	"enabled_events" jsonb NOT NULL,
	"secret_sealed" text NOT NULL,
	"previous_secret_sealed" text,
	"previous_secret_expires_at" timestamp with time zone,
	"last_event_id" text,
	"last_event_type" text,
	"last_event_at" timestamp with time zone,
	"last_event_secret" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_config_webhook" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "billing_audit_log_at_idx" ON "billing_audit_log" USING btree ("at");