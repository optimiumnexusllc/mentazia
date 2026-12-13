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
ALTER TABLE "agent_feed_items" ADD CONSTRAINT "agent_feed_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_reports" ADD CONSTRAINT "agent_reports_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_feed_items_brand_item_idx" ON "agent_feed_items" USING btree ("brand_id","item_id");--> statement-breakpoint
CREATE INDEX "agent_feed_items_brand_position_idx" ON "agent_feed_items" USING btree ("brand_id","position");--> statement-breakpoint
CREATE INDEX "agent_reports_brand_kind_idx" ON "agent_reports" USING btree ("brand_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_settings_feed_token_idx" ON "agent_settings" USING btree ("feed_token");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_settings_mcp_token_idx" ON "agent_settings" USING btree ("mcp_token");