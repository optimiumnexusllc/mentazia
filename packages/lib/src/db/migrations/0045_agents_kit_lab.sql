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
CREATE TABLE "geo_kit_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"recommendation_key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"target" text,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"applied_via" text,
	"applied_at" timestamp with time zone,
	"revert_data" jsonb,
	"error" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_kit_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "geo_kit_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"recommendation_key" text NOT NULL,
	"status" text DEFAULT 'todo' NOT NULL,
	"prompt_ids" text[] DEFAULT '{}' NOT NULL,
	"baseline" jsonb,
	"done_at" timestamp with time zone,
	"done_by" text,
	"delegated_to" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_kit_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "geo_kit_state" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"signals" jsonb,
	"profile" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evaluated_at" timestamp with time zone,
	"pages_scanned" integer DEFAULT 0 NOT NULL,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_kit_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "apply_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"asset_id" uuid,
	"asset_kind" text NOT NULL,
	"asset_title" text NOT NULL,
	"target" text,
	"action" text NOT NULL,
	"channel" text NOT NULL,
	"mode" text,
	"outcome" text NOT NULL,
	"actor_user_id" text,
	"payload_hash" text,
	"before" jsonb,
	"after" jsonb,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apply_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_hosted_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"path" text NOT NULL,
	"content_type" text NOT NULL,
	"body" text NOT NULL,
	"asset_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_hosted_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_hosted_sites" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_hosted_sites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_wordpress_links" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"secret_sealed" text NOT NULL,
	"secret_hint" text NOT NULL,
	"rest_base" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"capabilities" jsonb,
	"last_error" text,
	"checked_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_wordpress_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agent_feed_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"item_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"valid" boolean NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_feed_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agent_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"score" integer NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agent_settings" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"feed_token" text NOT NULL,
	"mcp_token" text NOT NULL,
	"mcp_enabled" boolean DEFAULT false NOT NULL,
	"feed_source" text DEFAULT 'auto' NOT NULL,
	"feed_source_url" text DEFAULT '' NOT NULL,
	"feed_enabled" boolean DEFAULT false NOT NULL,
	"seller_name" text DEFAULT '' NOT NULL,
	"store_country" text DEFAULT '' NOT NULL,
	"target_countries" text[] DEFAULT '{}' NOT NULL,
	"default_currency" text DEFAULT '' NOT NULL,
	"return_policy_url" text DEFAULT '' NOT NULL,
	"return_days" integer,
	"accepts_returns" boolean,
	"privacy_url" text DEFAULT '' NOT NULL,
	"terms_url" text DEFAULT '' NOT NULL,
	"shipping_price" text DEFAULT '' NOT NULL,
	"profile" jsonb,
	"feed_refreshed_at" timestamp with time zone,
	"feed_error" text,
	"feed_stats" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"target" text NOT NULL,
	"secret" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_channels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"rule_id" uuid,
	"channel_id" uuid,
	"dedupe_key" text NOT NULL,
	"status" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"kind" text NOT NULL,
	"threshold" real,
	"channel_ids" uuid[] DEFAULT '{}' NOT NULL,
	"min_interval_hours" integer DEFAULT 24 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "community_snapshots" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "community_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "conversation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"persona_id" uuid,
	"persona_name" text,
	"model" text NOT NULL,
	"provider" text NOT NULL,
	"version" text NOT NULL,
	"web_search_enabled" boolean NOT NULL,
	"turns" jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lab_personas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lab_personas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lab_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"page" jsonb NOT NULL,
	"baseline" jsonb,
	"draft_id" uuid,
	"questions" jsonb NOT NULL,
	"trials" integer NOT NULL,
	"calls" integer NOT NULL,
	"result" jsonb,
	"error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "lab_tests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lab_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"calls" integer NOT NULL,
	"test_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lab_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_conversations" (
	"prompt_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"persona_ids" uuid[] DEFAULT '{}' NOT NULL,
	"follow_ups" text[] DEFAULT '{}' NOT NULL,
	"last_run_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prompt_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
ALTER TABLE "geo_kit_assets" ADD CONSTRAINT "geo_kit_assets_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_kit_items" ADD CONSTRAINT "geo_kit_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_kit_state" ADD CONSTRAINT "geo_kit_state_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_events" ADD CONSTRAINT "apply_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_events" ADD CONSTRAINT "apply_events_asset_id_geo_kit_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."geo_kit_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_hosted_files" ADD CONSTRAINT "brand_hosted_files_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_hosted_files" ADD CONSTRAINT "brand_hosted_files_asset_id_geo_kit_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."geo_kit_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_hosted_sites" ADD CONSTRAINT "brand_hosted_sites_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_wordpress_links" ADD CONSTRAINT "brand_wordpress_links_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_feed_items" ADD CONSTRAINT "agent_feed_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_reports" ADD CONSTRAINT "agent_reports_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_channels" ADD CONSTRAINT "alert_channels_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_rule_id_alert_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."alert_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_channel_id_alert_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."alert_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_snapshots" ADD CONSTRAINT "community_snapshots_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_runs" ADD CONSTRAINT "conversation_runs_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_runs" ADD CONSTRAINT "conversation_runs_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_runs" ADD CONSTRAINT "conversation_runs_persona_id_lab_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."lab_personas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_personas" ADD CONSTRAINT "lab_personas_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_tests" ADD CONSTRAINT "lab_tests_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_usage" ADD CONSTRAINT "lab_usage_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_usage" ADD CONSTRAINT "lab_usage_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_conversations" ADD CONSTRAINT "prompt_conversations_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_conversations" ADD CONSTRAINT "prompt_conversations_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_bot_alerts_subject_idx" ON "ai_bot_alerts" USING btree ("brand_id","kind","subject");--> statement-breakpoint
CREATE INDEX "ai_bot_alerts_open_idx" ON "ai_bot_alerts" USING btree ("brand_id","resolved_at");--> statement-breakpoint
CREATE INDEX "geo_kit_assets_brand_idx" ON "geo_kit_assets" USING btree ("brand_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_kit_items_brand_key_idx" ON "geo_kit_items" USING btree ("brand_id","recommendation_key");--> statement-breakpoint
CREATE INDEX "apply_events_brand_idx" ON "apply_events" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "apply_events_asset_idx" ON "apply_events" USING btree ("asset_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_hosted_files_path_idx" ON "brand_hosted_files" USING btree ("brand_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_hosted_sites_token_idx" ON "brand_hosted_sites" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_feed_items_brand_item_idx" ON "agent_feed_items" USING btree ("brand_id","item_id");--> statement-breakpoint
CREATE INDEX "agent_feed_items_brand_position_idx" ON "agent_feed_items" USING btree ("brand_id","position");--> statement-breakpoint
CREATE INDEX "agent_reports_brand_kind_idx" ON "agent_reports" USING btree ("brand_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_settings_feed_token_idx" ON "agent_settings" USING btree ("feed_token");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_settings_mcp_token_idx" ON "agent_settings" USING btree ("mcp_token");--> statement-breakpoint
CREATE INDEX "alert_channels_brand_idx" ON "alert_channels" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "alert_events_brand_idx" ON "alert_events" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "alert_events_dedupe_idx" ON "alert_events" USING btree ("rule_id","channel_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "alert_rules_brand_idx" ON "alert_rules" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "conversation_runs_prompt_idx" ON "conversation_runs" USING btree ("prompt_id","created_at");--> statement-breakpoint
CREATE INDEX "lab_personas_brand_idx" ON "lab_personas" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "lab_tests_brand_idx" ON "lab_tests" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "lab_usage_org_idx" ON "lab_usage" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "prompt_conversations_brand_idx" ON "prompt_conversations" USING btree ("brand_id");