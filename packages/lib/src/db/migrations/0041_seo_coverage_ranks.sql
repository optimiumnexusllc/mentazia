CREATE TABLE "brand_keyword_ranks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"keyword_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"engine" text NOT NULL,
	"position" integer,
	"url" text,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ai_overview" jsonb,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_keyword_ranks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_keywords" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"keyword" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_keywords" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_page_index" (
	"brand_id" text NOT NULL,
	"url" text NOT NULL,
	"lastmod" timestamp with time zone,
	"google_state" text,
	"google_source" text,
	"google_coverage" text,
	"google_impressions" integer DEFAULT 0 NOT NULL,
	"google_clicks" integer DEFAULT 0 NOT NULL,
	"google_last_crawl" timestamp with time zone,
	"google_checked_at" timestamp with time zone,
	"bing_http_status" integer,
	"bing_last_crawl" timestamp with time zone,
	"bing_checked_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_page_index_brand_id_url_pk" PRIMARY KEY("brand_id","url")
);
--> statement-breakpoint
ALTER TABLE "brand_page_index" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "rank_country" text;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "rank_language" text;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "rank_device" text DEFAULT 'mobile' NOT NULL;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "ranks_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "ranks_error" text;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "backlinks_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "backlinks_error" text;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "cited_sources_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brand_search_settings" ADD COLUMN "coverage_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "brand_keyword_ranks" ADD CONSTRAINT "brand_keyword_ranks_keyword_id_brand_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."brand_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_keyword_ranks" ADD CONSTRAINT "brand_keyword_ranks_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_keywords" ADD CONSTRAINT "brand_keywords_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_page_index" ADD CONSTRAINT "brand_page_index_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_keyword_ranks_keyword_idx" ON "brand_keyword_ranks" USING btree ("keyword_id","engine","checked_at");--> statement-breakpoint
CREATE INDEX "brand_keyword_ranks_brand_idx" ON "brand_keyword_ranks" USING btree ("brand_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_keywords_brand_keyword_idx" ON "brand_keywords" USING btree ("brand_id",lower("keyword"));--> statement-breakpoint
CREATE INDEX "brand_page_index_state_idx" ON "brand_page_index" USING btree ("brand_id","google_state");