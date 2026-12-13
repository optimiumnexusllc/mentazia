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
ALTER TABLE "brand_content_settings" ADD CONSTRAINT "brand_content_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_deliverable_id_geo_service_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."geo_service_deliverables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_generations" ADD CONSTRAINT "content_generations_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_generations" ADD CONSTRAINT "content_generations_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_demand" ADD CONSTRAINT "prompt_demand_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_demand" ADD CONSTRAINT "prompt_demand_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_ideas" ADD CONSTRAINT "prompt_ideas_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_ideas" ADD CONSTRAINT "prompt_ideas_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_drafts_brand_idx" ON "content_drafts" USING btree ("brand_id","updated_at");--> statement-breakpoint
CREATE INDEX "content_generations_org_idx" ON "content_generations" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "prompt_demand_brand_idx" ON "prompt_demand" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "prompt_ideas_brand_idx" ON "prompt_ideas" USING btree ("brand_id","status");