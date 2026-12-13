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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_kit_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
ALTER TABLE "geo_kit_assets" ADD CONSTRAINT "geo_kit_assets_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_events" ADD CONSTRAINT "apply_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apply_events" ADD CONSTRAINT "apply_events_asset_id_geo_kit_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."geo_kit_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_hosted_files" ADD CONSTRAINT "brand_hosted_files_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_hosted_files" ADD CONSTRAINT "brand_hosted_files_asset_id_geo_kit_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."geo_kit_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_hosted_sites" ADD CONSTRAINT "brand_hosted_sites_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_wordpress_links" ADD CONSTRAINT "brand_wordpress_links_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_kit_assets_brand_idx" ON "geo_kit_assets" USING btree ("brand_id","status");--> statement-breakpoint
CREATE INDEX "apply_events_brand_idx" ON "apply_events" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "apply_events_asset_idx" ON "apply_events" USING btree ("asset_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_hosted_files_path_idx" ON "brand_hosted_files" USING btree ("brand_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_hosted_sites_token_idx" ON "brand_hosted_sites" USING btree ("token");