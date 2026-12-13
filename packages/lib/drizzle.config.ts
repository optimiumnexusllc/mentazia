import { defineConfig } from "drizzle-kit";
export default defineConfig({
	schema: [
		"./src/db/schema.ts",
		"./src/db/schema-auth.ts",
		"./src/db/schema-ai-bots.ts",
		"./src/db/schema-agency.ts",
		"./src/db/schema-facts.ts",
		"./src/db/schema-content.ts",
		"./src/db/schema-shopping.ts",
	],
	out: "./src/db/migrations",
	dialect: "postgresql",
	dbCredentials: {
		url: process.env.DATABASE_URL!,
	},
});
