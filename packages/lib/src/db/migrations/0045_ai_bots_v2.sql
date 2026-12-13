CREATE TABLE "ai_bot_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"severity" text NOT NULL,
	"details" jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"notified_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ai_bot_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_collect_settings" ADD COLUMN "webhook_url" text;--> statement-breakpoint
ALTER TABLE "ai_collect_settings" ADD COLUMN "webhook_secret" text;--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ADD COLUMN "signed_hits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ADD COLUMN "challenged_hits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ADD COLUMN "duration_ms" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ADD COLUMN "timed_hits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_traffic_events" ADD COLUMN "verified_by" text;--> statement-breakpoint
ALTER TABLE "ai_traffic_events" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "ai_traffic_events" ADD COLUMN "challenged" boolean;--> statement-breakpoint
ALTER TABLE "ai_bot_alerts" ADD CONSTRAINT "ai_bot_alerts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_bot_alerts_subject_idx" ON "ai_bot_alerts" USING btree ("brand_id","kind","subject");--> statement-breakpoint
CREATE INDEX "ai_bot_alerts_open_idx" ON "ai_bot_alerts" USING btree ("brand_id","resolved_at");