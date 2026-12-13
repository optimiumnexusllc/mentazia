CREATE TABLE "fact_check_budget" (
	"brand_id" text NOT NULL,
	"day" text NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "fact_check_budget_brand_id_day_pk" PRIMARY KEY("brand_id","day")
);
--> statement-breakpoint
ALTER TABLE "fact_check_budget" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accuracy_errors" ADD COLUMN "seen_in" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "keyword_volumes" ADD COLUMN "ai_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "keyword_volumes" ADD COLUMN "google_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fact_check_budget" ADD CONSTRAINT "fact_check_budget_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- A row written before the split may hide a failed source behind its nulls; dating only the non-null side has it asked again.
UPDATE "keyword_volumes" SET "ai_fetched_at" = "fetched_at" WHERE "ai_volume" IS NOT NULL;--> statement-breakpoint
UPDATE "keyword_volumes" SET "google_fetched_at" = "fetched_at" WHERE "google_volume" IS NOT NULL;--> statement-breakpoint
UPDATE "accuracy_errors" e SET "seen_in" = s."seen_in"
FROM (
	SELECT o."error_id", array_agg(DISTINCT r."prompt_id"::text || '|' || o."model") AS "seen_in"
	FROM "accuracy_error_occurrences" o
	JOIN "prompt_runs" r ON r."id" = o."run_id"
	GROUP BY o."error_id"
) s
WHERE s."error_id" = e."id";
