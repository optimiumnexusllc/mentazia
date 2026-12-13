ALTER TABLE "keyword_volumes" ADD COLUMN "ai_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "keyword_volumes" ADD COLUMN "google_fetched_at" timestamp with time zone;--> statement-breakpoint
-- A row written before the split may hide a failed source behind its nulls; dating only the non-null side has it asked again.
UPDATE "keyword_volumes" SET "ai_fetched_at" = "fetched_at" WHERE "ai_volume" IS NOT NULL;--> statement-breakpoint
UPDATE "keyword_volumes" SET "google_fetched_at" = "fetched_at" WHERE "google_volume" IS NOT NULL;
