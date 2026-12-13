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
ALTER TABLE "brand_access_links" ADD CONSTRAINT "brand_access_links_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_deliveries" ADD CONSTRAINT "client_report_deliveries_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_schedules" ADD CONSTRAINT "client_report_schedules_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_schedules" ADD CONSTRAINT "client_report_schedules_share_link_id_brand_access_links_id_fk" FOREIGN KEY ("share_link_id") REFERENCES "public"."brand_access_links"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_report_unsubscribes" ADD CONSTRAINT "client_report_unsubscribes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_free_plans" ADD CONSTRAINT "organization_free_plans_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brand_access_links_token_hash_idx" ON "brand_access_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "brand_access_links_brand_idx" ON "brand_access_links" USING btree ("brand_id","kind");--> statement-breakpoint
CREATE INDEX "client_report_deliveries_brand_idx" ON "client_report_deliveries" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "client_report_schedules_due_idx" ON "client_report_schedules" USING btree ("next_send_at");--> statement-breakpoint
CREATE INDEX "organization_free_plans_user_idx" ON "organization_free_plans" USING btree ("activated_by_user_id");