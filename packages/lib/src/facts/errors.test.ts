import { describe, expect, it } from "vitest";
import {
	applyCleanCheck,
	applySighting,
	bySeverity,
	canSetStatus,
	errorFingerprint,
	manualStatusPatch,
	probableSources,
	type TrackedError,
} from "./errors";

const at = (iso: string) => new Date(iso);

function tracked(overrides: Partial<TrackedError> = {}): TrackedError {
	return {
		status: "new",
		lastSeenAt: at("2026-12-01T09:00:00Z"),
		models: ["chatgpt"],
		seenIn: ["p1|chatgpt"],
		cleanDays: 0,
		lastCleanDay: null,
		occurrences: 1,
		...overrides,
	};
}

describe("grouping wrong claims", () => {
	it("treats the same wrong value as one error, however it is written", () => {
		const fact = { factId: "f1", factLabel: "Téléphone" };
		expect(errorFingerprint({ ...fact, stated: "+225 07-00 00.00" })).toBe(
			errorFingerprint({ ...fact, stated: "+22507000000" }),
		);
		expect(errorFingerprint({ ...fact, stated: "Société Générale" })).toBe(
			errorFingerprint({ ...fact, stated: "societe generale" }),
		);
	});

	it("keeps different wrong values, or different facts, apart", () => {
		expect(errorFingerprint({ factId: "f1", factLabel: "Prix", stated: "10 000 FCFA" })).not.toBe(
			errorFingerprint({ factId: "f1", factLabel: "Prix", stated: "12 000 FCFA" }),
		);
		expect(errorFingerprint({ factId: "f1", factLabel: "Prix", stated: "10" })).not.toBe(
			errorFingerprint({ factId: "f2", factLabel: "Prix", stated: "10" }),
		);
	});
});

describe("error lifecycle", () => {
	it("counts a repeat, adds the model and restarts the count toward fixed", () => {
		const patch = applySighting(tracked({ cleanDays: 2, lastCleanDay: "2026-12-03" }), {
			at: at("2026-12-04T08:00:00Z"),
			model: "gemini",
			promptId: "p2",
		});
		expect(patch).toMatchObject({
			occurrences: 2,
			models: ["chatgpt", "gemini"],
			seenIn: ["p1|chatgpt", "p2|gemini"],
			cleanDays: 0,
			lastCleanDay: null,
		});
		expect(patch.status).toBeUndefined();
	});

	it("reopens a fixed error that comes back", () => {
		const patch = applySighting(tracked({ status: "fixed" }), {
			at: at("2026-12-09T08:00:00Z"),
			model: "chatgpt",
			promptId: "p1",
		});
		expect(patch.status).toBe("new");
	});

	it("leaves an ignored or false-positive error as the customer set it", () => {
		expect(
			applySighting(tracked({ status: "ignored" }), { at: at("2026-12-09"), model: "chatgpt", promptId: "p1" }).status,
		).toBe(undefined);
		expect(
			applySighting(tracked({ status: "false_positive" }), { at: at("2026-12-09"), model: "chatgpt", promptId: "p1" })
				.status,
		).toBe(undefined);
	});

	it("marks an error fixed after three clean collection days", () => {
		let error = tracked();
		const days = ["2026-12-02T07:00:00Z", "2026-12-03T07:00:00Z", "2026-12-04T07:00:00Z"];
		const statuses = days.map((day) => {
			const patch = applyCleanCheck(error, { at: at(day), model: "chatgpt", promptId: "p1" });
			error = { ...error, ...patch };
			return error.status;
		});
		expect(statuses).toEqual(["new", "new", "fixed"]);
	});

	it("counts a day once, only after the last sighting, and only from the question and model where it was seen", () => {
		const error = tracked({ lastCleanDay: "2026-12-02", cleanDays: 1 });
		expect(applyCleanCheck(error, { at: at("2026-12-02T20:00:00Z"), model: "chatgpt", promptId: "p1" })).toBeNull();
		expect(applyCleanCheck(tracked(), { at: at("2026-12-01T20:00:00Z"), model: "chatgpt", promptId: "p1" })).toBeNull();
		expect(
			applyCleanCheck(tracked(), { at: at("2026-12-05T07:00:00Z"), model: "perplexity", promptId: "p1" }),
		).toBeNull();
		expect(applyCleanCheck(tracked(), { at: at("2026-12-05T07:00:00Z"), model: "chatgpt", promptId: "p2" })).toBeNull();
		expect(
			applyCleanCheck(tracked({ status: "ignored" }), { at: at("2026-12-05"), model: "chatgpt", promptId: "p1" }),
		).toBeNull();
	});

	it("lets a person move an error to any other status, and reopening clears the count", () => {
		expect(canSetStatus("new", "fixing")).toBe(true);
		expect(canSetStatus("fixed", "new")).toBe(true);
		expect(canSetStatus("new", "new")).toBe(false);
		expect(canSetStatus("new", "deleted")).toBe(false);
		expect(manualStatusPatch("fixing", at("2026-12-05"))).toMatchObject({ cleanDays: 0, lastCleanDay: null });
		expect(manualStatusPatch("ignored", at("2026-12-05")).cleanDays).toBeUndefined();
	});
});

describe("ranking and sources", () => {
	it("puts errors on important facts first, then the most repeated", () => {
		const base = { lastSeenAt: at("2026-12-01") };
		const sorted = [
			{ ...base, id: "low", importance: "low", occurrences: 9 },
			{ ...base, id: "high-rare", importance: "high", occurrences: 1 },
			{ ...base, id: "high-often", importance: "high", occurrences: 4 },
		].sort(bySeverity);
		expect(sorted.map((error) => error.id)).toEqual(["high-often", "high-rare", "low"]);
	});

	it("names the domains the faulty answers cite most, once per answer", () => {
		expect(
			probableSources([
				{ sources: ["https://www.annuaire.example/acme", "https://annuaire.example/other"] },
				{ sources: ["https://annuaire.example/acme", "https://blog.example/post"] },
				{ sources: ["not a url"] },
			]),
		).toEqual([
			{ domain: "annuaire.example", count: 2 },
			{ domain: "blog.example", count: 1 },
		]);
	});
});
