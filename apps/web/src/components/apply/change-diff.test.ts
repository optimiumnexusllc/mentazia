import { describe, expect, it } from "vitest";
import { lineDiff } from "./change-diff";

describe("before/after diff", () => {
	it("keeps unchanged lines and marks removed and added ones", () => {
		expect(lineDiff("# Acme\nAncien\nFin", "# Acme\nNouveau\nFin")).toEqual([
			{ kind: "same", text: "# Acme" },
			{ kind: "removed", text: "Ancien" },
			{ kind: "added", text: "Nouveau" },
			{ kind: "same", text: "Fin" },
		]);
	});

	it("shows everything as added when there was nothing before", () => {
		expect(
			lineDiff("", "a\nb")
				.filter((op) => op.kind === "added")
				.map((op) => op.text),
		).toEqual(["a", "b"]);
	});
});
