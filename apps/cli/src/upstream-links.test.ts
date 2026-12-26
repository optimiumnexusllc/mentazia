import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Sources the CLI ships: its own and the site audit it runs. */
const ROOTS = [here, path.resolve(here, "../../../packages/site-audit/src")];

async function shippedSources(dir: string): Promise<string[]> {
	const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true });
	return entries
		.filter((e) => e.isFile() && e.name.endsWith(".ts") && !e.name.endsWith(".test.ts"))
		.map((e) => path.join(e.parentPath, e.name));
}

// Mentazia is a fork of Elmo: what the CLI prints, links to or reports to must be Mentazia's.
const UPSTREAM = [
	"elmohq.com",
	"github.com/elmohq",
	"@elmohq/cli@latest",
	"registry.npmjs.org/@elmohq",
	"phc_Jhx9LnI9cTDFHpQmpOzJSDTW127qD9pFU65KRnYym6z",
	"ElmoBot",
	"Elmo Cloud",
	"small team",
];

describe("CLI sources", () => {
	it("never send users, data or update checks to Elmo", async () => {
		const files = (await Promise.all(ROOTS.map(shippedSources))).flat();
		const texts = await Promise.all(files.map((file) => fs.readFile(file, "utf8")));
		const hits = files.flatMap((file, i) =>
			UPSTREAM.filter((needle) => texts[i].includes(needle)).map((needle) => `${path.relative(here, file)}: ${needle}`),
		);
		expect(hits).toEqual([]);
	});
});
