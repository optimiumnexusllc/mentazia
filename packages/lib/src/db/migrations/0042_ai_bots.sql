CREATE TABLE "ai_collect_settings" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"key_hash" text,
	"key_hint" text,
	"key_created_at" timestamp with time zone,
	"site_id" text NOT NULL,
	"last_event_at" timestamp with time zone,
	"ga4_property" text,
	"ga4_status" text,
	"ga4_error" text,
	"ga4_checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_collect_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_conversion_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"assistant" text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"conversions" integer DEFAULT 0 NOT NULL,
	"value" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_conversion_daily_pk" PRIMARY KEY("brand_id","day","assistant","name","currency")
);
--> statement-breakpoint
ALTER TABLE "ai_conversion_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_crawler_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"crawler_id" text NOT NULL,
	"verification" text NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_crawler_daily_pk" PRIMARY KEY("brand_id","day","crawler_id","verification","path","status")
);
--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_ga4_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"assistant" text NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"key_events" double precision DEFAULT 0 NOT NULL,
	"revenue" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_ga4_daily_pk" PRIMARY KEY("brand_id","day","assistant")
);
--> statement-breakpoint
ALTER TABLE "ai_ga4_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_referral_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"assistant" text NOT NULL,
	"path" text NOT NULL,
	"visits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_referral_daily_pk" PRIMARY KEY("brand_id","day","assistant","path")
);
--> statement-breakpoint
ALTER TABLE "ai_referral_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_traffic_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"crawler_id" text,
	"verification" text,
	"path" text,
	"status" integer,
	"bytes" bigint,
	"assistant" text,
	"visit_hash" text,
	"name" text,
	"value" double precision,
	"currency" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_traffic_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_collect_settings" ADD CONSTRAINT "ai_collect_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_conversion_daily" ADD CONSTRAINT "ai_conversion_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ADD CONSTRAINT "ai_crawler_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ga4_daily" ADD CONSTRAINT "ai_ga4_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_referral_daily" ADD CONSTRAINT "ai_referral_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_traffic_events" ADD CONSTRAINT "ai_traffic_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_collect_settings_key_hash_idx" ON "ai_collect_settings" USING btree ("key_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_collect_settings_site_id_idx" ON "ai_collect_settings" USING btree ("site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_traffic_events_dedupe_idx" ON "ai_traffic_events" USING btree ("brand_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "ai_traffic_events_visit_idx" ON "ai_traffic_events" USING btree ("brand_id","visit_hash");--> statement-breakpoint
CREATE INDEX "ai_traffic_events_received_idx" ON "ai_traffic_events" USING btree ("received_at");