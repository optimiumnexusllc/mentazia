CREATE TABLE "billing_catalog_prices" (
	"stripe_price_id" text PRIMARY KEY NOT NULL,
	"price_key" text NOT NULL,
	"livemode" boolean NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_catalog_prices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "billing_catalog_prices_key_idx" ON "billing_catalog_prices" USING btree ("price_key");