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
ALTER TABLE "brand_edge_sites" ADD CONSTRAINT "brand_edge_sites_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_page_revisions" ADD CONSTRAINT "edge_page_revisions_page_id_edge_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."edge_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_page_revisions" ADD CONSTRAINT "edge_page_revisions_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_pages" ADD CONSTRAINT "edge_pages_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_serve_daily" ADD CONSTRAINT "edge_serve_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brand_edge_sites_token_idx" ON "brand_edge_sites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "edge_page_revisions_page_idx" ON "edge_page_revisions" USING btree ("page_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "edge_pages_brand_path_idx" ON "edge_pages" USING btree ("brand_id","path");