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
CREATE TABLE "brand_access_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"token_hash" text NOT NULL,
	"token_hint" text NOT NULL,
	"token_sealed" text,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_access_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_report_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"recipient" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"period_days" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_report_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_report_schedules" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"frequency" text DEFAULT 'monthly' NOT NULL,
	"locale" text DEFAULT 'fr' NOT NULL,
	"recipients" text[] DEFAULT '{}'::text[] NOT NULL,
	"share_link_id" uuid,
	"next_send_at" timestamp with time zone NOT NULL,
	"last_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_report_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_report_unsubscribes" (
	"brand_id" text NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_report_unsubscribes_pk" PRIMARY KEY("brand_id","email")
);
--> statement-breakpoint
ALTER TABLE "client_report_unsubscribes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_free_plans" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"activated_by_user_id" text NOT NULL,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organization_free_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "accuracy_error_occurrences" (
	"error_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"model" text NOT NULL,
	"excerpt" text NOT NULL,
	"sources" text[] DEFAULT '{}' NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "accuracy_error_occurrences_error_id_run_id_pk" PRIMARY KEY("error_id","run_id")
);
--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "accuracy_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"fact_id" uuid,
	"fact_label" text NOT NULL,
	"category" text NOT NULL,
	"importance" text DEFAULT 'medium' NOT NULL,
	"expected" text NOT NULL,
	"stated" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"occurrences" integer DEFAULT 0 NOT NULL,
	"models" text[] DEFAULT '{}' NOT NULL,
	"clean_days" integer DEFAULT 0 NOT NULL,
	"last_clean_day" text,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accuracy_errors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"category" text NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"evidence" text DEFAULT '' NOT NULL,
	"importance" text DEFAULT 'medium' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_facts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fact_checks" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"model" text NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"supported" integer DEFAULT 0 NOT NULL,
	"contradicted" integer DEFAULT 0 NOT NULL,
	"unverifiable" integer DEFAULT 0 NOT NULL,
	"claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checker" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fact_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_content_settings" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tone" text DEFAULT '' NOT NULL,
	"wordpress_url" text,
	"wordpress_user" text,
	"wordpress_password" text,
	"wordpress_type" text DEFAULT 'posts' NOT NULL,
	"wordpress_status" text,
	"wordpress_checked_at" timestamp with time zone,
	"demand_checked_at" timestamp with time zone,
	"demand_error" text,
	"ideas_checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_content_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "content_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"title" text NOT NULL,
	"meta_description" text DEFAULT '' NOT NULL,
	"markdown" text NOT NULL,
	"facts_to_check" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"language" text DEFAULT 'fr' NOT NULL,
	"source" jsonb NOT NULL,
	"model" text,
	"wordpress_post_id" integer,
	"wordpress_link" text,
	"wordpress_pushed_at" timestamp with time zone,
	"deliverable_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "content_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_generations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "keyword_volumes" (
	"keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"ai_volume" integer,
	"ai_trend" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"google_volume" integer,
	"google_trend" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "keyword_volumes_keyword_location_code_language_code_pk" PRIMARY KEY("keyword","location_code","language_code")
);
--> statement-breakpoint
ALTER TABLE "keyword_volumes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_demand" (
	"prompt_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"prompt_value" text NOT NULL,
	"keywords" text[] DEFAULT '{}' NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"ai_volume" integer,
	"google_volume" integer,
	"trend" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trend_source" text,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "prompt_demand" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"prompt" text NOT NULL,
	"query" text NOT NULL,
	"source" text NOT NULL,
	"signal" integer DEFAULT 0 NOT NULL,
	"keyword" text NOT NULL,
	"ai_volume" integer,
	"google_volume" integer,
	"status" text DEFAULT 'new' NOT NULL,
	"prompt_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prompt_ideas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "run_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"prompt_id" uuid NOT NULL,
	"model" text NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"position" smallint NOT NULL,
	"name" text NOT NULL,
	"product_brand" text,
	"price" double precision,
	"currency" text,
	"price_text" text,
	"merchant" text,
	"url" text,
	"rating" double precision,
	"owner" text NOT NULL,
	"competitor_name" text,
	"source" text NOT NULL,
	"confidence" double precision NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "run_shopping" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"prompt_id" uuid NOT NULL,
	"model" text NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"product_count" integer DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"stamp" text NOT NULL,
	"derived_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_shopping" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "ai_country" text;--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "ai_language" text;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "ai_country" text;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "ai_language" text;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "ai_localization" text;--> statement-breakpoint
ALTER TABLE "ai_collect_settings" ADD CONSTRAINT "ai_collect_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_conversion_daily" ADD CONSTRAINT "ai_conversion_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_crawler_daily" ADD CONSTRAINT "ai_crawler_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ga4_daily" ADD CONSTRAINT "ai_ga4_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_referral_daily" ADD CONSTRAINT "ai_referral_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_traffic_events" ADD CONSTRAINT "ai_traffic_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_access_links" ADD CONSTRAINT "brand_access_links_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_deliveries" ADD CONSTRAINT "client_report_deliveries_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_schedules" ADD CONSTRAINT "client_report_schedules_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_schedules" ADD CONSTRAINT "client_report_schedules_share_link_id_brand_access_links_id_fk" FOREIGN KEY ("share_link_id") REFERENCES "public"."brand_access_links"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_unsubscribes" ADD CONSTRAINT "client_report_unsubscribes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_free_plans" ADD CONSTRAINT "organization_free_plans_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ADD CONSTRAINT "accuracy_error_occurrences_error_id_accuracy_errors_id_fk" FOREIGN KEY ("error_id") REFERENCES "public"."accuracy_errors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ADD CONSTRAINT "accuracy_error_occurrences_run_id_prompt_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."prompt_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ADD CONSTRAINT "accuracy_error_occurrences_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_errors" ADD CONSTRAINT "accuracy_errors_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_errors" ADD CONSTRAINT "accuracy_errors_fact_id_brand_facts_id_fk" FOREIGN KEY ("fact_id") REFERENCES "public"."brand_facts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_facts" ADD CONSTRAINT "brand_facts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_checks" ADD CONSTRAINT "fact_checks_run_id_prompt_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."prompt_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_checks" ADD CONSTRAINT "fact_checks_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_content_settings" ADD CONSTRAINT "brand_content_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_deliverable_id_geo_service_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."geo_service_deliverables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_generations" ADD CONSTRAINT "content_generations_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_generations" ADD CONSTRAINT "content_generations_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_demand" ADD CONSTRAINT "prompt_demand_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_demand" ADD CONSTRAINT "prompt_demand_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_ideas" ADD CONSTRAINT "prompt_ideas_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_ideas" ADD CONSTRAINT "prompt_ideas_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_products" ADD CONSTRAINT "run_products_run_id_run_shopping_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run_shopping"("run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_products" ADD CONSTRAINT "run_products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_shopping" ADD CONSTRAINT "run_shopping_run_id_prompt_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."prompt_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_shopping" ADD CONSTRAINT "run_shopping_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_collect_settings_key_hash_idx" ON "ai_collect_settings" USING btree ("key_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_collect_settings_site_id_idx" ON "ai_collect_settings" USING btree ("site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_traffic_events_dedupe_idx" ON "ai_traffic_events" USING btree ("brand_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "ai_traffic_events_visit_idx" ON "ai_traffic_events" USING btree ("brand_id","visit_hash");--> statement-breakpoint
CREATE INDEX "ai_traffic_events_received_idx" ON "ai_traffic_events" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_access_links_token_hash_idx" ON "brand_access_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "brand_access_links_brand_idx" ON "brand_access_links" USING btree ("brand_id","kind");--> statement-breakpoint
CREATE INDEX "client_report_deliveries_brand_idx" ON "client_report_deliveries" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "client_report_schedules_due_idx" ON "client_report_schedules" USING btree ("next_send_at");--> statement-breakpoint
CREATE INDEX "organization_free_plans_user_idx" ON "organization_free_plans" USING btree ("activated_by_user_id");--> statement-breakpoint
CREATE INDEX "accuracy_error_occurrences_error_idx" ON "accuracy_error_occurrences" USING btree ("error_id","seen_at");--> statement-breakpoint
CREATE UNIQUE INDEX "accuracy_errors_brand_fingerprint_idx" ON "accuracy_errors" USING btree ("brand_id","fingerprint");--> statement-breakpoint
CREATE INDEX "accuracy_errors_brand_status_idx" ON "accuracy_errors" USING btree ("brand_id","status","last_seen_at");--> statement-breakpoint
CREATE INDEX "accuracy_errors_brand_first_seen_idx" ON "accuracy_errors" USING btree ("brand_id","first_seen_at" DESC);--> statement-breakpoint
CREATE INDEX "brand_facts_brand_idx" ON "brand_facts" USING btree ("brand_id","position");--> statement-breakpoint
CREATE INDEX "fact_checks_brand_checked_idx" ON "fact_checks" USING btree ("brand_id","checked_at");--> statement-breakpoint
CREATE INDEX "fact_checks_brand_run_idx" ON "fact_checks" USING btree ("brand_id","run_at");--> statement-breakpoint
CREATE INDEX "content_drafts_brand_idx" ON "content_drafts" USING btree ("brand_id","updated_at");--> statement-breakpoint
CREATE INDEX "content_generations_org_idx" ON "content_generations" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "prompt_demand_brand_idx" ON "prompt_demand" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "prompt_ideas_brand_idx" ON "prompt_ideas" USING btree ("brand_id","status");--> statement-breakpoint
CREATE INDEX "run_products_brand_run_at_idx" ON "run_products" USING btree ("brand_id","run_at");--> statement-breakpoint
CREATE INDEX "run_products_run_idx" ON "run_products" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "run_shopping_brand_run_at_idx" ON "run_shopping" USING btree ("brand_id","run_at");