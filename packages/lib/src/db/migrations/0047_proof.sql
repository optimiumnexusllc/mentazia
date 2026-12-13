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
ALTER TABLE "barometer_answers" ADD CONSTRAINT "barometer_answers_panel_id_barometer_panels_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."barometer_panels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "barometer_snapshots" ADD CONSTRAINT "barometer_snapshots_panel_id_barometer_panels_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."barometer_panels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_studies" ADD CONSTRAINT "case_studies_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_study_consents" ADD CONSTRAINT "case_study_consents_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "barometer_answers_panel_month_idx" ON "barometer_answers" USING btree ("panel_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "barometer_panels_slug_idx" ON "barometer_panels" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "barometer_snapshots_panel_month_idx" ON "barometer_snapshots" USING btree ("panel_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "case_studies_slug_idx" ON "case_studies" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "case_studies_brand_idx" ON "case_studies" USING btree ("brand_id","generated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "case_study_consents_brand_idx" ON "case_study_consents" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "integration_check_runs_started_idx" ON "integration_check_runs" USING btree ("started_at");