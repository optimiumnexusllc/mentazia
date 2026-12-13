CREATE TABLE "accuracy_error_occurrences" (
	"error_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"model" text NOT NULL,
	"excerpt" text NOT NULL,
	"sources" text[] DEFAULT '{}' NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "accuracy_error_occurrences_error_id_run_id_pk" PRIMARY KEY("error_id","run_id")
);
--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "accuracy_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"fact_id" uuid,
	"fact_label" text NOT NULL,
	"category" text NOT NULL,
	"importance" text DEFAULT 'medium' NOT NULL,
	"expected" text NOT NULL,
	"stated" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"occurrences" integer DEFAULT 0 NOT NULL,
	"models" text[] DEFAULT '{}' NOT NULL,
	"clean_days" integer DEFAULT 0 NOT NULL,
	"last_clean_day" text,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accuracy_errors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "brand_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"category" text NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"evidence" text DEFAULT '' NOT NULL,
	"importance" text DEFAULT 'medium' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_facts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fact_checks" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"model" text NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"supported" integer DEFAULT 0 NOT NULL,
	"contradicted" integer DEFAULT 0 NOT NULL,
	"unverifiable" integer DEFAULT 0 NOT NULL,
	"claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checker" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fact_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ADD CONSTRAINT "accuracy_error_occurrences_error_id_accuracy_errors_id_fk" FOREIGN KEY ("error_id") REFERENCES "public"."accuracy_errors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ADD CONSTRAINT "accuracy_error_occurrences_run_id_prompt_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."prompt_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_error_occurrences" ADD CONSTRAINT "accuracy_error_occurrences_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_errors" ADD CONSTRAINT "accuracy_errors_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accuracy_errors" ADD CONSTRAINT "accuracy_errors_fact_id_brand_facts_id_fk" FOREIGN KEY ("fact_id") REFERENCES "public"."brand_facts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_facts" ADD CONSTRAINT "brand_facts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_checks" ADD CONSTRAINT "fact_checks_run_id_prompt_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."prompt_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_checks" ADD CONSTRAINT "fact_checks_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accuracy_error_occurrences_error_idx" ON "accuracy_error_occurrences" USING btree ("error_id","seen_at");--> statement-breakpoint
CREATE UNIQUE INDEX "accuracy_errors_brand_fingerprint_idx" ON "accuracy_errors" USING btree ("brand_id","fingerprint");--> statement-breakpoint
CREATE INDEX "accuracy_errors_brand_status_idx" ON "accuracy_errors" USING btree ("brand_id","status","last_seen_at");--> statement-breakpoint
CREATE INDEX "accuracy_errors_brand_first_seen_idx" ON "accuracy_errors" USING btree ("brand_id","first_seen_at" DESC);--> statement-breakpoint
CREATE INDEX "brand_facts_brand_idx" ON "brand_facts" USING btree ("brand_id","position");--> statement-breakpoint
CREATE INDEX "fact_checks_brand_checked_idx" ON "fact_checks" USING btree ("brand_id","checked_at");--> statement-breakpoint
CREATE INDEX "fact_checks_brand_run_idx" ON "fact_checks" USING btree ("brand_id","run_at");