CREATE TABLE "fact_check_budget" (
	"brand_id" text NOT NULL,
	"day" text NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "fact_check_budget_brand_id_day_pk" PRIMARY KEY("brand_id","day")
);
--> statement-breakpoint
ALTER TABLE "fact_check_budget" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fact_check_budget" ADD CONSTRAINT "fact_check_budget_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;