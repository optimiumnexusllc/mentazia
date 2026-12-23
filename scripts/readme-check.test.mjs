import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localTargets, missingTargets } from "./readme/check.mjs";

test("finds images and links to files of the repository, in Markdown and HTML", () => {
	const markdown = [
		'<p align="center"><img src="apps/web/public/logo.png" alt="Logo" width="96"></p>',
		"![Tableau de bord](docs/captures/tableau-de-bord.png)",
		"Voir [l’installation](docs/exploitation/installation.md#prerequis) et [LANCEMENT.md](LANCEMENT.md).",
		"[licence]: LICENSE.md",
	].join("\n");
	assert.deepEqual(localTargets(markdown).sort(), [
		"LANCEMENT.md",
		"LICENSE.md",
		"apps/web/public/logo.png",
		"docs/captures/tableau-de-bord.png",
		"docs/exploitation/installation.md",
	]);
});

test("leaves out web addresses, anchors, e-mail and code", () => {
	const markdown = [
		"[Site](https://mentazia.example) [haut](#installation) [écrire](mailto:contact@mentazia.example)",
		"![Build](https://github.com/o/r/actions/workflows/build.yaml/badge.svg)",
		"`[pas un lien](absent.md)`",
		"```bash\ncurl -fsSL https://x.example/get.sh -o get.sh  # [ici](absent.md)\n```",
	].join("\n");
	assert.deepEqual(localTargets(markdown), []);
});

test("reports a capture or a document that does not exist", () => {
	const dir = mkdtempSync(join(tmpdir(), "readme-check-"));
	try {
		mkdirSync(join(dir, "docs/captures"), { recursive: true });
		writeFileSync(join(dir, "docs/captures/accueil.png"), "");
		const markdown =
			"![Accueil](docs/captures/accueil.png)\n![Tarifs](docs/captures/tarifs.png)\n[Doc](docs/absent.md)";
		assert.deepEqual(missingTargets(markdown, dir), ["docs/captures/tarifs.png", "docs/absent.md"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
