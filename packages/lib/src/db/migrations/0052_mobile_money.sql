CREATE TABLE "mobile_money_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"provider" text,
	"payment_id" uuid,
	"organization_id" text,
	"actor" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_money_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mobile_money_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"organization_id" text,
	"created_by_user_id" text,
	"purpose" text DEFAULT 'subscription' NOT NULL,
	"provider" text NOT NULL,
	"mode" text NOT NULL,
	"plan" text,
	"months" integer,
	"amount" integer NOT NULL,
	"currency" text NOT NULL,
	"country" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider_transaction_id" text,
	"payment_url" text,
	"payment_method" text,
	"payer_phone_masked" text,
	"failure_reason" text,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"check_count" integer DEFAULT 0 NOT NULL,
	"receipt_sent_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"refund_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mobile_money_payments_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mobile_money_providers" (
	"provider" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"sealed_credentials" text NOT NULL,
	"credential_hint" text NOT NULL,
	"countries" text[] DEFAULT '{}'::text[] NOT NULL,
	"webhook_token" text NOT NULL,
	"tested_at" timestamp with time zone,
	"test_ok" boolean DEFAULT false NOT NULL,
	"test_message" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mobile_money_providers_webhook_token_unique" UNIQUE("webhook_token")
);
--> statement-breakpoint
ALTER TABLE "mobile_money_providers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mobile_money_webhook_receipts" (
	"provider" text NOT NULL,
	"digest" text NOT NULL,
	"reference" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_money_webhook_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prepaid_plans" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"plan" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"last_payment_id" uuid,
	"reminder_7_sent_for" timestamp with time zone,
	"reminder_1_sent_for" timestamp with time zone,
	"ended_notice_sent_for" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prepaid_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mobile_money_payments" ADD CONSTRAINT "mobile_money_payments_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepaid_plans" ADD CONSTRAINT "prepaid_plans_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mobile_money_events_payment_idx" ON "mobile_money_events" USING btree ("payment_id","at");--> statement-breakpoint
CREATE INDEX "mobile_money_events_at_idx" ON "mobile_money_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "mobile_money_payments_org_idx" ON "mobile_money_payments" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "mobile_money_payments_status_idx" ON "mobile_money_payments" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_money_payments_provider_tx_idx" ON "mobile_money_payments" USING btree ("provider","provider_transaction_id") WHERE "mobile_money_payments"."provider_transaction_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_money_webhook_receipts_digest_idx" ON "mobile_money_webhook_receipts" USING btree ("provider","digest");--> statement-breakpoint
CREATE INDEX "mobile_money_webhook_receipts_received_idx" ON "mobile_money_webhook_receipts" USING btree ("received_at");