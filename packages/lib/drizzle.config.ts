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
		"./src/db/schema-kit.ts",
		"./src/db/schema-apply.ts",
		"./src/db/schema-agentic.ts",
		"./src/db/schema-lab.ts",
		"./src/db/schema-edge.ts",
		"./src/db/schema-cms.ts",
		"./src/db/schema-demand.ts",
		"./src/db/schema-roi.ts",
		"./src/db/schema-portfolio.ts",
		"./src/db/schema-proof.ts",
		"./src/db/schema-public-tools.ts",
	],
	out: "./src/db/migrations",
	dialect: "postgresql",
	dbCredentials: {
		url: process.env.DATABASE_URL!,
	},
});
