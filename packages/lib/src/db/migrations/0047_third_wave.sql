CREATE TABLE "brand_edge_sites" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"token_sealed" text NOT NULL,
	"token_hint" text NOT NULL,
	"platform" text,
	"active" boolean DEFAULT true NOT NULL,
	"markdown_enabled" boolean DEFAULT true NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"heartbeat_version" text,
	"heartbeat_platform" text,
	"heartbeat_synced_at" timestamp with time zone,
	"last_test" jsonb,
	"last_test_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_edge_sites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "edge_page_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"markdown" text NOT NULL,
	"content_hash" text NOT NULL,
	"source_hash" text NOT NULL,
	"source_changed_at" timestamp with time zone NOT NULL,
	"words" integer DEFAULT 0 NOT NULL,
	"facts" integer DEFAULT 0 NOT NULL,
	"faqs" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reviewed_by_user_id" text,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "edge_page_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "edge_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"url" text NOT NULL,
	"path" text NOT NULL,
	"title" text,
	"live_revision_id" uuid,
	"latest_revision_id" uuid,
	"removed_at" timestamp with time zone,
	"last_fetched_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "edge_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "edge_serve_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"bot_id" text NOT NULL,
	"kind" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "edge_serve_daily_brand_id_day_bot_id_kind_pk" PRIMARY KEY("brand_id","day","bot_id","kind")
);
--> statement-breakpoint
ALTER TABLE "edge_serve_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_connectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"platform" text NOT NULL,
	"auth" text DEFAULT 'token' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"credentials_sealed" text NOT NULL,
	"credentials_hint" text NOT NULL,
	"access_expires_at" timestamp with time zone,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"capabilities" jsonb,
	"last_error" text,
	"checked_at" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_connectors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "connector_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"platform" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"actor_user_id" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connector_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "connector_oauth_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"platform" text NOT NULL,
	"shop" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"return_path" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connector_oauth_states" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
CREATE TABLE "revenue_channel_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"channel" text NOT NULL,
	"currency" text NOT NULL,
	"revenue" double precision DEFAULT 0 NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "revenue_channel_daily_pk" PRIMARY KEY("brand_id","day","channel")
);
--> statement-breakpoint
ALTER TABLE "revenue_channel_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_costs" (
	"brand_id" text NOT NULL,
	"month" text NOT NULL,
	"currency" text NOT NULL,
	"subscription" double precision DEFAULT 0 NOT NULL,
	"services" double precision DEFAULT 0 NOT NULL,
	"content" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "revenue_costs_pk" PRIMARY KEY("brand_id","month")
);
--> statement-breakpoint
ALTER TABLE "revenue_costs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_fx_manual" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"rate" double precision NOT NULL,
	CONSTRAINT "revenue_fx_manual_pk" PRIMARY KEY("brand_id","day","base","quote")
);
--> statement-breakpoint
ALTER TABLE "revenue_fx_manual" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_fx_rates" (
	"day" date NOT NULL,
	"currency" text NOT NULL,
	"per_eur" double precision NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "revenue_fx_rates_pk" PRIMARY KEY("day","currency","source")
);
--> statement-breakpoint
ALTER TABLE "revenue_fx_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"source" text NOT NULL,
	"order_key" text NOT NULL,
	"match_keys" text[] DEFAULT '{}' NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"currency" text NOT NULL,
	"amount" double precision NOT NULL,
	"status" text NOT NULL,
	"last_assistant" text,
	"first_assistant" text,
	"landing_path" text,
	"evidence" text,
	"source_updated_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "revenue_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_refunds" (
	"brand_id" text NOT NULL,
	"source" text NOT NULL,
	"order_key" text NOT NULL,
	"refund_key" text NOT NULL,
	"amount" double precision NOT NULL,
	"currency" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "revenue_refunds_pk" PRIMARY KEY("brand_id","source","order_key","refund_key")
);
--> statement-breakpoint
ALTER TABLE "revenue_refunds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_settings" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"webhook_token" text NOT NULL,
	"shopify_secret" text,
	"shopify_secret_hint" text,
	"shopify_shop" text,
	"shopify_last_at" timestamp with time zone,
	"shopify_error" text,
	"woo_last_at" timestamp with time zone,
	"ga4_last_at" timestamp with time zone,
	"ga4_status" text,
	"ga4_error" text,
	"ga4_currency" text,
	"reporting_currency" text DEFAULT 'EUR' NOT NULL,
	"gross_margin_pct" double precision,
	"report_recipients" text[] DEFAULT '{}' NOT NULL,
	"report_locale" text DEFAULT 'fr' NOT NULL,
	"report_last_month" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "revenue_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invitation_brand_scopes" (
	"invitation_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitation_brand_scopes_pk" PRIMARY KEY("invitation_id","brand_id")
);
--> statement-breakpoint
ALTER TABLE "invitation_brand_scopes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "member_brand_scopes" (
	"member_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_brand_scopes_pk" PRIMARY KEY("member_id","brand_id")
);
--> statement-breakpoint
ALTER TABLE "member_brand_scopes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prospect_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"website" text NOT NULL,
	"country" text,
	"language" text,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompts" text[] DEFAULT '{}' NOT NULL,
	"models" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"summary" jsonb,
	"share_token_hash" text,
	"share_token_hint" text,
	"share_expires_at" timestamp with time zone,
	"share_view_count" integer DEFAULT 0 NOT NULL,
	"share_last_viewed_at" timestamp with time zone,
	"converted_brand_id" text,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prospect_audits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prospect_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prospect_id" uuid NOT NULL,
	"prompt" text NOT NULL,
	"model" text NOT NULL,
	"provider" text,
	"version" text NOT NULL,
	"web_search_enabled" boolean NOT NULL,
	"raw_output" jsonb NOT NULL,
	"web_queries" text[] DEFAULT '{}' NOT NULL,
	"text_content" text DEFAULT '' NOT NULL,
	"brand_mentioned" boolean NOT NULL,
	"competitors_mentioned" text[] DEFAULT '{}' NOT NULL,
	"cited_domains" text[] DEFAULT '{}' NOT NULL,
	"ai_country" text,
	"ai_language" text,
	"ai_localization" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prospect_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_cursors" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"scanned_until" timestamp with time zone NOT NULL,
	"daily_done_for" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "webhook_cursors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event_id" uuid,
	"event_type" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_status_code" integer,
	"last_error" text,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"url" text NOT NULL,
	"secret_sealed" text NOT NULL,
	"secret_hint" text NOT NULL,
	"events" text[] DEFAULT '{}' NOT NULL,
	"brand_ids" text[] DEFAULT '{}' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"disabled_at" timestamp with time zone,
	"disabled_reason" text,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text,
	"type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_prompt_states" (
	"brand_id" text NOT NULL,
	"prompt_id" uuid NOT NULL,
	"mentioned" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_prompt_states_pk" PRIMARY KEY("brand_id","prompt_id")
);
--> statement-breakpoint
ALTER TABLE "webhook_prompt_states" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "barometer_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"panel_id" uuid NOT NULL,
	"month" text NOT NULL,
	"model" text NOT NULL,
	"provider" text NOT NULL,
	"prompt" text NOT NULL,
	"text" text,
	"mentioned" text[] NOT NULL,
	"localization" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "barometer_answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "barometer_panels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"sector_fr" text NOT NULL,
	"sector_en" text NOT NULL,
	"country" text NOT NULL,
	"language" text NOT NULL,
	"prompts" text[] NOT NULL,
	"brands" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "barometer_panels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "barometer_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"panel_id" uuid NOT NULL,
	"month" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "barometer_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "case_studies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"naming" text NOT NULL,
	"display_name" text NOT NULL,
	"data" jsonb NOT NULL,
	"generated_by" text NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "case_studies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "case_study_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"naming" text NOT NULL,
	"anonymized_label" text,
	"consent_text" text NOT NULL,
	"granted_by" text NOT NULL,
	"granted_by_email" text NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text
);
--> statement-breakpoint
ALTER TABLE "case_study_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "integration_check_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"summary" jsonb NOT NULL,
	"results" jsonb NOT NULL,
	"alerted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "integration_check_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brand_edge_sites" ADD CONSTRAINT "brand_edge_sites_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_page_revisions" ADD CONSTRAINT "edge_page_revisions_page_id_edge_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."edge_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_page_revisions" ADD CONSTRAINT "edge_page_revisions_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_pages" ADD CONSTRAINT "edge_pages_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_serve_daily" ADD CONSTRAINT "edge_serve_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_connectors" ADD CONSTRAINT "brand_connectors_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_events" ADD CONSTRAINT "connector_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_oauth_states" ADD CONSTRAINT "connector_oauth_states_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_demand_state" ADD CONSTRAINT "brand_demand_state_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_budget" ADD CONSTRAINT "demand_budget_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_prompts" ADD CONSTRAINT "demand_prompts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_prompts" ADD CONSTRAINT "demand_prompts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_serp_features" ADD CONSTRAINT "demand_serp_features_keyword_id_brand_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."brand_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_serp_features" ADD CONSTRAINT "demand_serp_features_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_topics" ADD CONSTRAINT "demand_topics_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_channel_daily" ADD CONSTRAINT "revenue_channel_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_costs" ADD CONSTRAINT "revenue_costs_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_fx_manual" ADD CONSTRAINT "revenue_fx_manual_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_orders" ADD CONSTRAINT "revenue_orders_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_refunds" ADD CONSTRAINT "revenue_refunds_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_settings" ADD CONSTRAINT "revenue_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_brand_scopes" ADD CONSTRAINT "invitation_brand_scopes_invitation_id_invitation_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_brand_scopes" ADD CONSTRAINT "invitation_brand_scopes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_brand_scopes" ADD CONSTRAINT "member_brand_scopes_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_brand_scopes" ADD CONSTRAINT "member_brand_scopes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_brand_scopes" ADD CONSTRAINT "member_brand_scopes_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_audits" ADD CONSTRAINT "prospect_audits_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_audits" ADD CONSTRAINT "prospect_audits_converted_brand_id_brands_id_fk" FOREIGN KEY ("converted_brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_runs" ADD CONSTRAINT "prospect_runs_prospect_id_prospect_audits_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospect_audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_cursors" ADD CONSTRAINT "webhook_cursors_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_event_id_webhook_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."webhook_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_prompt_states" ADD CONSTRAINT "webhook_prompt_states_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_prompt_states" ADD CONSTRAINT "webhook_prompt_states_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "barometer_answers" ADD CONSTRAINT "barometer_answers_panel_id_barometer_panels_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."barometer_panels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "barometer_snapshots" ADD CONSTRAINT "barometer_snapshots_panel_id_barometer_panels_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."barometer_panels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_studies" ADD CONSTRAINT "case_studies_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_study_consents" ADD CONSTRAINT "case_study_consents_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brand_edge_sites_token_idx" ON "brand_edge_sites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "edge_page_revisions_page_idx" ON "edge_page_revisions" USING btree ("page_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "edge_pages_brand_path_idx" ON "edge_pages" USING btree ("brand_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_connectors_platform_idx" ON "brand_connectors" USING btree ("brand_id","platform");--> statement-breakpoint
CREATE INDEX "connector_events_brand_idx" ON "connector_events" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "demand_prompts_brand_key_idx" ON "demand_prompts" USING btree ("brand_id","key");--> statement-breakpoint
CREATE INDEX "demand_prompts_brand_status_idx" ON "demand_prompts" USING btree ("brand_id","status","score");--> statement-breakpoint
CREATE INDEX "demand_serp_features_brand_idx" ON "demand_serp_features" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "demand_topics_brand_key_idx" ON "demand_topics" USING btree ("brand_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "revenue_orders_key_idx" ON "revenue_orders" USING btree ("brand_id","source","order_key");--> statement-breakpoint
CREATE INDEX "revenue_orders_brand_time_idx" ON "revenue_orders" USING btree ("brand_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "revenue_settings_webhook_token_idx" ON "revenue_settings" USING btree ("webhook_token");--> statement-breakpoint
CREATE INDEX "member_brand_scopes_brand_idx" ON "member_brand_scopes" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "prospect_audits_org_created_idx" ON "prospect_audits" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "prospect_audits_share_token_idx" ON "prospect_audits" USING btree ("share_token_hash");--> statement-breakpoint
CREATE INDEX "prospect_runs_prospect_idx" ON "prospect_runs" USING btree ("prospect_id");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_endpoint_event_idx" ON "webhook_deliveries" USING btree ("endpoint_id","event_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_endpoint_created_idx" ON "webhook_deliveries" USING btree ("endpoint_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_endpoints_org_idx" ON "webhook_endpoints" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_dedupe_idx" ON "webhook_events" USING btree ("organization_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "webhook_events_org_created_idx" ON "webhook_events" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "barometer_answers_panel_month_idx" ON "barometer_answers" USING btree ("panel_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "barometer_panels_slug_idx" ON "barometer_panels" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "barometer_snapshots_panel_month_idx" ON "barometer_snapshots" USING btree ("panel_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "case_studies_slug_idx" ON "case_studies" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "case_studies_brand_idx" ON "case_studies" USING btree ("brand_id","generated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "case_study_consents_brand_idx" ON "case_study_consents" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "integration_check_runs_started_idx" ON "integration_check_runs" USING btree ("started_at");