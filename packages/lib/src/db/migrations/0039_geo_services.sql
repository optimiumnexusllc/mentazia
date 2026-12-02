CREATE TABLE "geo_service_deliverables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"target" text DEFAULT '' NOT NULL,
	"brief" text DEFAULT '' NOT NULL,
	"draft" text DEFAULT '' NOT NULL,
	"published_url" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"origin" text DEFAULT 'manual' NOT NULL,
	"due_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_service_deliverables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "geo_service_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"deliverable_id" uuid,
	"side" text NOT NULL,
	"author_id" text,
	"author_name" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_service_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "geo_service_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text,
	"brand_id" text,
	"source" text DEFAULT 'app' NOT NULL,
	"offer" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text DEFAULT '' NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"website" text DEFAULT '' NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"interests" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"locale" text DEFAULT 'fr' NOT NULL,
	"quote_amount" integer,
	"quote_currency" text,
	"internal_notes" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "geo_service_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "geo_service_deliverables" ADD CONSTRAINT "geo_service_deliverables_request_id_geo_service_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."geo_service_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_service_events" ADD CONSTRAINT "geo_service_events_request_id_geo_service_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."geo_service_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_service_events" ADD CONSTRAINT "geo_service_events_deliverable_id_geo_service_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."geo_service_deliverables"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_service_requests" ADD CONSTRAINT "geo_service_requests_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_service_requests" ADD CONSTRAINT "geo_service_requests_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_service_deliverables_request_idx" ON "geo_service_deliverables" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX "geo_service_events_request_idx" ON "geo_service_events" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX "geo_service_requests_org_idx" ON "geo_service_requests" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "geo_service_requests_status_idx" ON "geo_service_requests" USING btree ("status","created_at");