CREATE TABLE "brand_search_settings" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"indexnow_key" text,
	"indexnow_enabled" boolean DEFAULT false NOT NULL,
	"indexnow_host" text,
	"indexnow_verified_at" timestamp with time zone,
	"indexnow_last_at" timestamp with time zone,
	"indexnow_last_outcome" text,
	"indexnow_last_count" integer DEFAULT 0 NOT NULL,
	"indexnow_cursor" timestamp with time zone,
	"google_property" text,
	"google_status" text,
	"google_error" text,
	"google_checked_at" timestamp with time zone,
	"bing_api_key" text,
	"bing_site_url" text,
	"bing_status" text,
	"bing_error" text,
	"bing_checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_search_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_search_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"provider" text NOT NULL,
	"data" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_search_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD CONSTRAINT "brand_search_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_search_snapshots" ADD CONSTRAINT "brand_search_snapshots_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_search_snapshots_brand_idx" ON "brand_search_snapshots" USING btree ("brand_id","provider","fetched_at");