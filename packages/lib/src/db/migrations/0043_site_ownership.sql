CREATE TABLE "brand_site_verifications" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"domain" text,
	"method" text,
	"verified_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_site_verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "organization_free_plans_user_idx";--> statement-breakpoint
ALTER TABLE "content_drafts" ADD COLUMN "wordpress_site_url" text;--> statement-breakpoint
UPDATE "content_drafts" AS d SET "wordpress_site_url" = s."wordpress_url" FROM "brand_content_settings" AS s WHERE s."brand_id" = d."brand_id" AND d."wordpress_post_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "organization_free_plans" AS f USING "organization_free_plans" AS earlier WHERE f."activated_by_user_id" = earlier."activated_by_user_id" AND (earlier."activated_at", earlier."organization_id") < (f."activated_at", f."organization_id");--> statement-breakpoint
ALTER TABLE "brand_site_verifications" ADD CONSTRAINT "brand_site_verifications_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "organization_free_plans_user_idx" ON "organization_free_plans" USING btree ("activated_by_user_id");