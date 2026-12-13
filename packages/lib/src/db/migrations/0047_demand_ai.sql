CREATE TABLE "brand_demand_state" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"topics_at" timestamp with time zone,
	"discovery_at" timestamp with time zone,
	"topics_note" text,
	"discovery_note" text,
	"sources" text[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_demand_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "demand_api_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demand_api_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "demand_budget" (
	"brand_id" text NOT NULL,
	"month" text NOT NULL,
	"reserved_usd" real DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "demand_budget_brand_id_month_pk" PRIMARY KEY("brand_id","month")
);
--> statement-breakpoint
ALTER TABLE "demand_budget" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "demand_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"key" text NOT NULL,
	"prompt" text NOT NULL,
	"query" text NOT NULL,
	"origins" text[] DEFAULT '{}' NOT NULL,
	"topic_key" text,
	"keyword" text DEFAULT '' NOT NULL,
	"stage" text NOT NULL,
	"intent" text NOT NULL,
	"prompt_type" text DEFAULT 'other' NOT NULL,
	"estimate" jsonb,
	"factors" jsonb NOT NULL,
	"score" real DEFAULT 0 NOT NULL,
	"competitors" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"prompt_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demand_prompts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "demand_serp_features" (
	"keyword_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"keyword" text NOT NULL,
	"ai_overview" boolean DEFAULT false NOT NULL,
	"overview_cited" boolean DEFAULT false NOT NULL,
	"overview_references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"people_also_ask" text[] DEFAULT '{}' NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"ai_mode" jsonb
);
--> statement-breakpoint
ALTER TABLE "demand_serp_features" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "demand_topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"core" text[] DEFAULT '{}' NOT NULL,
	"keywords" text[] DEFAULT '{}' NOT NULL,
	"questions" text[] DEFAULT '{}' NOT NULL,
	"tracked_prompts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"estimate" jsonb,
	"prompt_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trend" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trend_direction" text,
	"trend_change" real,
	"peak_months" integer[] DEFAULT '{}' NOT NULL,
	"brand_share" real,
	"share_of_voice" real,
	"leader" text,
	"leader_share" real,
	"runs" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demand_topics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brand_demand_state" ADD CONSTRAINT "brand_demand_state_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_budget" ADD CONSTRAINT "demand_budget_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_prompts" ADD CONSTRAINT "demand_prompts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_prompts" ADD CONSTRAINT "demand_prompts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_serp_features" ADD CONSTRAINT "demand_serp_features_keyword_id_brand_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."brand_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_serp_features" ADD CONSTRAINT "demand_serp_features_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_topics" ADD CONSTRAINT "demand_topics_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "demand_prompts_brand_key_idx" ON "demand_prompts" USING btree ("brand_id","key");--> statement-breakpoint
CREATE INDEX "demand_prompts_brand_status_idx" ON "demand_prompts" USING btree ("brand_id","status","score");--> statement-breakpoint
CREATE INDEX "demand_serp_features_brand_idx" ON "demand_serp_features" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "demand_topics_brand_key_idx" ON "demand_topics" USING btree ("brand_id","key");