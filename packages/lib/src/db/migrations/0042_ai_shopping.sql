CREATE TABLE "run_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"brand_id" text NOT NULL,
	"prompt_id" uuid NOT NULL,
	"model" text NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"position" smallint NOT NULL,
	"name" text NOT NULL,
	"product_brand" text,
	"price" double precision,
	"currency" text,
	"price_text" text,
	"merchant" text,
	"url" text,
	"rating" double precision,
	"owner" text NOT NULL,
	"competitor_name" text,
	"source" text NOT NULL,
	"confidence" double precision NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "run_shopping" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"prompt_id" uuid NOT NULL,
	"model" text NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"product_count" integer DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"stamp" text NOT NULL,
	"derived_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_shopping" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "run_products" ADD CONSTRAINT "run_products_run_id_run_shopping_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run_shopping"("run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_products" ADD CONSTRAINT "run_products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_shopping" ADD CONSTRAINT "run_shopping_run_id_prompt_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."prompt_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_shopping" ADD CONSTRAINT "run_shopping_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_products_brand_run_at_idx" ON "run_products" USING btree ("brand_id","run_at");--> statement-breakpoint
CREATE INDEX "run_products_run_idx" ON "run_products" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "run_shopping_brand_run_at_idx" ON "run_shopping" USING btree ("brand_id","run_at");