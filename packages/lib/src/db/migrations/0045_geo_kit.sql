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
ALTER TABLE "geo_kit_assets" ADD CONSTRAINT "geo_kit_assets_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_kit_items" ADD CONSTRAINT "geo_kit_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_kit_state" ADD CONSTRAINT "geo_kit_state_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_kit_assets_brand_idx" ON "geo_kit_assets" USING btree ("brand_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "geo_kit_items_brand_key_idx" ON "geo_kit_items" USING btree ("brand_id","recommendation_key");