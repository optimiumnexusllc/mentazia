/**
 * Packs integrations/wordpress/mentazia-geo into public/downloads/mentazia-geo.zip,
 * the file the app offers for download. Runs before every web build, so the zip
 * always matches the plugin's source and is never committed.
 */

import { createWriteStream, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ZipArchive } from "archiver";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, "../../../integrations/wordpress/mentazia-geo");
const target = resolve(here, "../public/downloads/mentazia-geo.zip");
// A fixed date, so file dates in the zip never reveal when the server was built.
const date = new Date("2026-01-01T00:00:00Z");

function files(dir: string): string[] {
	return readdirSync(dir)
		.sort()
		.flatMap((name) => {
			const path = join(dir, name);
			return statSync(path).isDirectory() ? files(path) : [path];
		});
}

const version = /Version:\s*([\d.]+)/.exec(readFileSync(join(source, "mentazia-geo.php"), "utf8"))?.[1];
if (!version) throw new Error("mentazia-geo.php has no Version header");

mkdirSync(dirname(target), { recursive: true });
const output = createWriteStream(target);
const zip = new ZipArchive({ zlib: { level: 9 } });
const done = new Promise<void>((resolveDone, reject) => {
	output.on("close", resolveDone);
	zip.on("error", reject);
});
zip.pipe(output);
// The plain-PHP tests are for development, not for sites.
for (const file of files(source).filter((path) => !relative(source, path).startsWith("tests"))) {
	zip.file(file, { name: `mentazia-geo/${relative(source, file)}`, date, mode: 0o644 });
}
await zip.finalize();
await done;
console.log(`WordPress plugin ${version} → ${relative(process.cwd(), target)} (${zip.pointer()} bytes)`);
